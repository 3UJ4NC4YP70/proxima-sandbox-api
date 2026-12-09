import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { posix } from "node:path";
import Docker from "dockerode";
import tar from "tar-stream";
import { PassThrough } from "node:stream";
import { z } from "zod";

const IMAGE = process.env.SANDBOX_IMAGE || "proxima-sandbox:latest";
const docker = new Docker({ socketPath: process.env.DOCKER_SOCKET || "/var/run/docker.sock" });
const CONTAINER_PREFIX = "proxima-sbx-";
const VOLUME_PREFIX = "proxima-ws-";
const LIMITS = { memory: 512 * 1024 * 1024, nanoCpus: 1_000_000_000, pidsLimit: 128 } as const;

export const commandSchema = z.object({
  workspace: z.string().min(4).max(48).regex(/^[a-z][a-z0-9-]*$/),
  cmd: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_./+-]+$/),
  args: z.array(z.string().max(8000)).max(64).default([]),
  cwd: z.string().max(512).default("/workspace"),
  timeoutMs: z.number().int().min(1000).max(300000).default(30000),
}).strict();
export const workspaceSchema = z.object({ workspace: z.string().min(4).max(48).regex(/^[a-z][a-z0-9-]*$/) }).strict();
export const createWorkspaceSchema = workspaceSchema.extend({ persistent: z.boolean().optional(), timeoutMs: z.number().int().min(1000).max(24 * 60 * 60 * 1000).optional() }).strict();
export const fileWriteSchema = workspaceSchema.extend({ path: z.string().min(1).max(512), content: z.string().max(1024 * 1024) }).strict();
export const fileReadSchema = workspaceSchema.extend({ path: z.string().min(1).max(512) }).strict();

export function authorized(request: Request): boolean {
  const expected = process.env.SANDBOX_API_SECRET ?? "";
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected); const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function workspacePath(input: string): string {
  if (!input || input.length > 512 || input.includes("\\") || input.includes("\0") || /[\r\n]/.test(input)) throw new Error("Invalid workspace path.");
  if (input.split("/").includes("..")) throw new Error("Parent-directory segments are not allowed.");
  const resolved = posix.normalize(posix.isAbsolute(input) ? input : posix.join("/workspace", input));
  if (resolved !== "/workspace" && !resolved.startsWith("/workspace/")) throw new Error("Path must stay inside /workspace.");
  return resolved;
}

function names(workspace: string) {
  if (!/^[a-z][a-z0-9-]{3,47}$/.test(workspace)) throw new Error("Invalid workspace name.");
  const suffix = createHash("sha256").update(workspace).digest("hex").slice(0, 32);
  return { container: `${CONTAINER_PREFIX}${suffix}`, volume: `${VOLUME_PREFIX}${suffix}` };
}

async function findContainer(name: string) {
  const container = docker.getContainer(name);
  try { await container.inspect(); return container; }
  catch (error) { if ((error as Error & { statusCode?: number }).statusCode === 404) return null; throw error; }
}

export async function getWorkspace(workspace: string, _create = false) {
  const id = names(workspace);
  let container = await findContainer(id.container);
  if (!container) {
    try {
      await docker.createVolume({ Name: id.volume, Labels: { "proxima.managed": "true" } });
    } catch (error) {
      if (!(error instanceof Error) || !/already exists/i.test(error.message)) throw error;
    }
    container = await docker.createContainer({
      name: id.container,
      Image: IMAGE,
      Cmd: ["sleep", "infinity"],
      Labels: { "proxima.managed": "true", "proxima.workspace": id.volume.slice(VOLUME_PREFIX.length) },
      WorkingDir: "/workspace",
      HostConfig: {
        AutoRemove: false,
        ReadonlyRootfs: true,
        NetworkMode: process.env.SANDBOX_NETWORK || "none",
        Memory: LIMITS.memory,
        NanoCpus: LIMITS.nanoCpus,
        PidsLimit: LIMITS.pidsLimit,
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges:true"],
        ShmSize: 64 * 1024 * 1024,
        Tmpfs: { "/tmp": "rw,noexec,nosuid,size=64m" },
        Binds: [`${id.volume}:/workspace`],
      },
    });
  }
  const state = await container.inspect();
  if (!state.State.Running) await container.start();
  return container;
}

function checkedExecCwd(input: string) {
  const resolved = workspacePath(input);
  return resolved;
}

export async function execute(input: z.infer<typeof commandSchema>) {
  const cwd = checkedExecCwd(input.cwd);
  const container = await getWorkspace(input.workspace);
  const exec = await container.exec({ Cmd: ["timeout", "--signal=TERM", "--kill-after=2s", `${Math.ceil(input.timeoutMs / 1000)}s`, input.cmd, ...input.args], WorkingDir: cwd, AttachStdout: true, AttachStderr: true, AttachStdin: false, Tty: false, User: "1000:1000" });
  const stream = await exec.start({ hijack: true, stdin: false });
  const stdout = new PassThrough(); const stderr = new PassThrough();
  container.modem.demuxStream(stream, stdout, stderr);
  const max = 65536;
  let out = Buffer.alloc(0); let err = Buffer.alloc(0); let truncated = false;
  const collect = (target: "out" | "err") => (chunk: Buffer) => {
    const current = target === "out" ? out : err;
    const remaining = Math.max(0, max - current.length);
    if (chunk.length > remaining) truncated = true;
    const next = Buffer.concat([current, chunk.subarray(0, remaining)]);
    if (target === "out") out = next; else err = next;
  };
  stdout.on("data", collect("out")); stderr.on("data", collect("err"));
  const started = Date.now();
  await new Promise<void>((resolve, reject) => { stream.once("end", resolve); stream.once("error", reject); });
  const result = await exec.inspect();
  const timedOut = result.ExitCode === 124 || result.ExitCode === 137;
  return { cmd: input.cmd, args: input.args, cwd, exitCode: result.ExitCode ?? 1, stdout: out.toString("utf8"), stderr: err.toString("utf8"), durationMs: Date.now() - started, timedOut, truncated };

}

async function canonicalPath(container: Docker.Container, input: string, allowMissing = false) {
  const resolved = workspacePath(input);
  const exec = await container.exec({ Cmd: ["realpath", allowMissing ? "-m" : "-e", "--", resolved], WorkingDir: "/workspace", AttachStdout: true, AttachStderr: true, Tty: false, User: "1000:1000" });
  const stream = await exec.start({ hijack: true, stdin: false });
  const output = new PassThrough(); const errors = new PassThrough(); let text = "";
  output.on("data", (chunk: Buffer) => { text += chunk.toString("utf8"); });
  container.modem.demuxStream(stream, output, errors);
  await new Promise<void>((resolve, reject) => { stream.once("end", () => resolve()); stream.once("error", reject); });
  const result = await exec.inspect(); const real = text.trim();
  if (result.ExitCode !== 0 || (real !== "/workspace" && !real.startsWith("/workspace/"))) throw new Error("Path must resolve inside /workspace.");
  return real;
}

async function runSmall(container: Docker.Container, args: string[]) {
  const exec = await container.exec({ Cmd: args, WorkingDir: "/workspace", AttachStdout: true, AttachStderr: true, Tty: false, User: "1000:1000" });
  const stream = await exec.start({ hijack: true, stdin: false });
  const output = new PassThrough(); const errors = new PassThrough();
  container.modem.demuxStream(stream, output, errors);
  await new Promise<void>((resolve, reject) => { stream.once("end", () => resolve()); stream.once("error", reject); });
  return exec.inspect();
}

export async function writeFile(workspace: string, path: string, content: string) {
  const container = await getWorkspace(workspace);
  const resolved = workspacePath(path);
  if (resolved === "/workspace") throw new Error("Path must name a file.");
  if (Buffer.byteLength(content) > 1024 * 1024) throw new Error("Workspace files must be 1 MiB or smaller.");
  const parent = await canonicalPath(container, posix.dirname(resolved), true);
  await runSmall(container, ["mkdir", "-p", "--", parent]);
  const safeParent = await canonicalPath(container, parent);
  const target = posix.join(safeParent, posix.basename(resolved));
  const tmp = posix.join(safeParent, `.proxima-${createHash("sha256").update(String(Date.now()) + Math.random()).digest("hex")}.tmp`);
  const archive = tar.pack();
  archive.entry({ name: posix.basename(tmp), mode: 0o600 }, Buffer.from(content, "utf8"));
  archive.finalize();
  const response = await container.putArchive(archive as unknown as NodeJS.ReadableStream, { path: safeParent }) as unknown as NodeJS.ReadWriteStream;
  await new Promise<void>((resolve, reject) => { response.once("end", resolve); response.once("error", reject); });
  const move = await runSmall(container, ["mv", "-fT", "--", tmp, target]);
  if (move.ExitCode !== 0) throw new Error("Could not save workspace file.");

}

export async function readFile(workspace: string, path: string): Promise<string | null> {
  const container = await getWorkspace(workspace);
  const real = await canonicalPath(container, path);
  const stat = await runSmall(container, ["stat", "-c", "%s", "--", real]);
  if (stat.ExitCode !== 0) return null;
  const cat = await container.exec({ Cmd: ["base64", "-w0", "--", real], WorkingDir: "/workspace", AttachStdout: true, AttachStderr: true, Tty: false, User: "1000:1000" });
  const stream = await cat.start({ hijack: true, stdin: false });
  const output = new PassThrough(); const errors = new PassThrough(); let encoded = "";
  output.on("data", (chunk: Buffer) => { encoded += chunk.toString("ascii"); }); container.modem.demuxStream(stream, output, errors);
  await new Promise<void>((resolve, reject) => { stream.once("end", resolve); stream.once("error", reject); });
  const result = await cat.inspect(); if (result.ExitCode !== 0) throw new Error("Could not read workspace file.");
  const bytes = Buffer.from(encoded, "base64"); if (bytes.length > 1024 * 1024) throw new Error("Workspace files must be 1 MiB or smaller.");
  return bytes.toString("base64");
}

export async function stopWorkspace(workspace: string) {
  const { container } = names(workspace); const vm = docker.getContainer(container);
  try { await vm.stop({ t: 10 }); } catch (error) { const code = (error as Error & { statusCode?: number }).statusCode; if (code !== 304 && code !== 404) throw error; }
  return { snapshotId: undefined };
}

export async function deleteWorkspace(workspace: string) {
  const id = names(workspace); const vm = docker.getContainer(id.container);
  try { await vm.remove({ force: true }); } catch (error) { if ((error as Error & { statusCode?: number }).statusCode !== 404) throw error; }
  try { await docker.getVolume(id.volume).remove(); } catch (error) { if ((error as Error & { statusCode?: number }).statusCode !== 404) throw error; }
}
