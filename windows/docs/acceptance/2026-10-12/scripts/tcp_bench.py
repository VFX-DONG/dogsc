# Send N raw 4K BGRA frames to ffmpeg over loopback TCP and time each send.
# Usage: python -I tcp_bench.py <ffmpeg output args...>
import socket, subprocess, sys, time
W, H, N = 3840, 2160, 90
srv = socket.socket(); srv.bind(("127.0.0.1", 0)); srv.listen(1)
port = srv.getsockname()[1]
url = f"tcp://127.0.0.1:{port}" + (sys.argv[1] if len(sys.argv) > 1 and sys.argv[1].startswith("?") else "")
out_args = [a for a in sys.argv[1:] if not a.startswith("?")] or ["-f", "null", "-"]
proc = subprocess.Popen(["ffmpeg", "-v", "error", "-f", "rawvideo", "-pixel_format", "bgra", "-video_size", f"{W}x{H}",
                         "-framerate", "30", "-i", url] + out_args)
conn, _ = srv.accept()
frames = [bytes([i * 40 % 256]) * (W * H * 4) for i in range(3)]
times = []
start = time.perf_counter()
for i in range(N):
    t = time.perf_counter(); conn.sendall(frames[i % 3]); times.append((time.perf_counter() - t) * 1000)
total = time.perf_counter() - start
conn.close()
try:
    proc.wait(timeout=5)
except subprocess.TimeoutExpired:
    proc.terminate()
times.sort()
print(f"{N} frames in {total:.2f}s = {N/total:.1f} fps; send ms p50 {times[N//2]:.1f} p90 {times[int(N*.9)]:.1f}")
