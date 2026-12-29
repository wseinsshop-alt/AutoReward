const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

// Run the actual helper in a private fixture. No sudo, system services,
// account, X11 or real VNC credentials. Only the test's own loopback socket.
async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ar-login-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const server = net.createServer(socket => socket.resume());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const port = server.address().port;
  const script = fs.readFileSync(path.join(__dirname, '../vnc-login.sh'), 'utf8')
    .replaceAll('/run/', dir + '/').replace('/var/lib/rust404promo', dir)
    .replace('/usr/share/novnc', dir).replace('$EUID == 0', '1 == 1')
    .replace('vnc_port=15901', 'vnc_port=' + port)
    .replace('SECONDS + 600)', 'SECONDS + 6)').replace('SECONDS + 60)', 'SECONDS + 2)')
    .replace('read -r -t 1 _', 'read -r -t 0.1 _');
  fs.writeFileSync(dir + '/login', script);
  fs.writeFileSync(dir + '/vnc.html', '');
  fs.writeFileSync(dir + '/Xauthority', 'temporary');
  const marker = dir + '/rust404promo-manual';
  for (const cmd of ['id','install','runuser','curl','xwininfo','x11vnc','websockify','systemctl']) {
    fs.writeFileSync(dir + '/' + cmd, [
      '#!/bin/bash',
      'case "$(basename "$0")" in',
      '  id) echo test ;;',
      '  install) mkdir -p "$PWD/auth" ;;',
      '  systemctl)',
      '    echo "$*" >> calls',
      '    if [[ $1 == is-active && -e started ]]; then exit 3; fi',
      '    if [[ $1 == restart ]]; then touch started; fi ;;',
      '  runuser)',
      '    case "$*" in',
      '      *-storepasswd*) for file in "$@"; do :; done; mkdir -p "$(dirname "$file")"; echo test > "$file" ;;',
      '      *xwininfo*) exit 0 ;;',
      '      *) echo PORT=' + port + '; exec sleep 25 ;;',
      '    esac ;;',
      'esac',
    ].join('\n'), {mode: 0o755});
  }
  function launch(tiger) {
    const child = spawn('bash', ['login', ...(tiger ? ['--tiger'] : [])], {
      cwd: dir, env: { PATH: dir + ':/usr/bin:/bin', TMPDIR: dir, LANG: 'C.UTF-8' },
    });
    let text = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { text += data; });
    const done = once(child, 'close');
    t.after(() => { if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL'); });
    async function until(pattern) {
      for (let i=0; i<150; i++) {
        if (pattern.test(text)) return;
        if (child.exitCode !== null) break;
        await delay(30);
      }
      assert.fail(text);
    }
    return {child, done, until};
  }
  async function connect() {
    const socket = net.connect(port, '127.0.0.1');
    t.after(() => socket.destroy());
    await once(socket, 'connect');
    await delay(300);
    return socket;
  }
  return {launch, connect, marker, dir};
}

test('last viewer leaves, reconnect resets grace, SSH remains open', {timeout: 16000}, async t => {
  const f = await fixture(t);
  const a = f.launch(false);
  // The earlier instruction also contains “Подключение готово”, before the marker exists.
  await a.until(/3\/3 · Подключение готово/);
  const b = f.launch(true);
  assert.equal((await b.done)[0], 1);
  assert.ok(fs.existsSync(f.marker));
  const first = await f.connect();
  first.destroy();
  await a.until(/Просмотр отключён/);
  const second = await f.connect();
  const third = await f.connect();
  second.destroy();
  await delay(2200);
  assert.ok(fs.existsSync(f.marker));
  third.destroy();
  assert.equal((await a.done)[0], 0);
  assert.ok(!fs.existsSync(f.marker));
  assert.match(fs.readFileSync(f.dir + '/calls','utf8'), /--no-block restart rust404promo.service/);
});

for (const [signal, code] of [['SIGHUP',129],['SIGINT',130],['SIGTERM',143],['EOF',0]]) {
  test('TigerVNC cleanup on ' + signal, {timeout: 10000}, async t => {
    const f = await fixture(t);
    const a = f.launch(true);
    await a.until(/3\/3 · Подключение готово/);
    if (signal === 'EOF') a.child.stdin.end();
    else a.child.kill(signal);
    assert.equal((await a.done)[0], code);
    assert.ok(!fs.existsSync(f.marker));
  });
}
