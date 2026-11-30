import { spawn } from 'node:child_process';

const port = process.env.PORT || '3000';
const proxy = spawn('node', ['--experimental-strip-types', 'apps/proxy/src/server.ts'], { stdio: 'inherit' });
const web = spawn('pnpm', ['--filter', '@splitvoice/web', 'preview', '--host', '0.0.0.0', '--port', port], { stdio: 'inherit' });

const jobs = [proxy, web];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const job of jobs) {
    if (job.pid && job.exitCode === null) {
      try { job.kill('SIGTERM'); } catch {}
    }
  }
  process.exitCode = code;
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop());
for (const job of jobs) {
  job.on('error', () => stop(1));
  job.on('exit', code => { if (!stopping) stop(code ?? 1); });
}
