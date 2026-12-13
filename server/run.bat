@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist .venv (
    echo [1/2] 建虚拟环境并装依赖...
    python -m venv .venv
    .venv\Scripts\python.exe -m pip install -q -i https://pypi.tuna.tsinghua.edu.cn/simple -r requirements.txt
)
echo [2/2] 启动： http://127.0.0.1:8000
set WEB_DIR=%~dp0..\web
.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000