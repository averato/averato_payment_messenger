#!/usr/bin/env python3
"""Parallel, resumable download of one large file by HTTP ranges, into <out>.part:
pieces of 256 MB on N threads, each written at its own offset; finished pieces are
recorded in <out>.pieces, so a restart fetches only what's missing. When all are in,
<out>.part becomes <out>.
   pget.py <url> <out> [threads]"""
import os, sys, threading, time, urllib.request
URL, OUT = sys.argv[1], sys.argv[2]
N = int(sys.argv[3]) if len(sys.argv) > 3 else 8
PIECE = 256 * 1024 * 1024
PART, LOG = OUT + '.part', OUT + '.pieces'
UA = {'User-Agent': 'averato-maps/1 (map data for our own tile server)'}
with urllib.request.urlopen(urllib.request.Request(URL, method='HEAD', headers=UA), timeout=60) as r:
    size = int(r.headers['Content-Length'])
done = set(int(x) for x in open(LOG).read().split()) if os.path.exists(LOG) else set()
# A part made by a plain sequential download: whole pieces already in it count as done.
if os.path.exists(PART) and not os.path.exists(LOG):
    done = set(range(os.path.getsize(PART) // PIECE))
    with open(LOG, 'w') as f: f.write(' '.join(map(str, sorted(done))) + '\n')
todo = [i for i in range((size + PIECE - 1) // PIECE) if i not in done]
fd = os.open(PART, os.O_RDWR | os.O_CREAT, 0o664)
os.ftruncate(fd, size)
lock = threading.Lock()
got = [0]
def work():
    while True:
        with lock:
            if not todo: return
            i = todo.pop(0)
        start, end = i * PIECE, min(size, (i + 1) * PIECE) - 1
        for attempt in range(30):
            try:
                req = urllib.request.Request(URL, headers={**UA, 'Range': f'bytes={start}-{end}'})
                with urllib.request.urlopen(req, timeout=60) as r:
                    if r.status != 206: raise IOError(f'status {r.status}')
                    pos = start
                    while True:
                        b = r.read(1 << 20)
                        if not b: break
                        os.pwrite(fd, b, pos); pos += len(b)
                        with lock: got[0] += len(b)
                if pos != end + 1: raise IOError(f'short piece {i}: {pos - start} of {end - start + 1}')
                with lock:
                    with open(LOG, 'a') as f: f.write(f'{i}\n')
                break
            except Exception as e:
                print(f'piece {i} attempt {attempt}: {e}', flush=True); time.sleep(10)
        else:
            print(f'piece {i} failed', flush=True); os._exit(1)
ts = [threading.Thread(target=work, daemon=True) for _ in range(N)]
for t in ts: t.start()
t0 = time.time()
while any(t.is_alive() for t in ts):
    time.sleep(60)
    print(f'{time.strftime("%H:%M")} {got[0] / (time.time() - t0) / 1048576:.1f} MB/s, {len(todo)} pieces left', flush=True)
os.fsync(fd); os.close(fd)
done = set(int(x) for x in open(LOG).read().split())
if len(done) == (size + PIECE - 1) // PIECE:
    os.rename(PART, OUT); os.remove(LOG); print('DONE', flush=True)
else:
    print('INCOMPLETE', flush=True); sys.exit(1)
