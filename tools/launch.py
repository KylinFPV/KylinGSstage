"""KylinGSstage 本地启动入口：起静态 HTTP 服务并打开浏览器。
配置来源：环境变量 KYLINGSSTAGE_PORT / KYLINGSSTAGE_BROWSER（兼容旧名 SCENESCOUT_PORT / SCENESCOUT_BROWSER），命令行 --port。
"""
import argparse
import functools
import http.server
import os
import socket
import subprocess
import sys
import threading
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def pick_port(start: int) -> int:
    for port in range(start, start + 50):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    raise RuntimeError(f"端口 {start}-{start + 49} 均被占用")


def main() -> None:
    parser = argparse.ArgumentParser()
    default_port = os.environ.get('KYLINGSSTAGE_PORT') or os.environ.get('SCENESCOUT_PORT', '8765')
    parser.add_argument("--port", type=int, default=int(default_port))
    args = parser.parse_args()
    port = pick_port(args.port)
    url = f"http://127.0.0.1:{port}/index.html"

    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)

    browser = os.environ.get('KYLINGSSTAGE_BROWSER') or os.environ.get('SCENESCOUT_BROWSER')
    threading.Thread(target=webbrowser.open, args=(url,), daemon=True).start()
    if browser:
        threading.Thread(target=subprocess.run, args=([browser, url],), daemon=True).start()

    print(f"KylinGSstage 已启动: {url}")
    print("关闭此窗口即停止服务。")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"启动失败: {e}", file=sys.stderr)
        sys.exit(1)
