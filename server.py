import os
import shutil
import time
import aiohttp
from aiohttp import web
from server import PromptServer

BASE_PATH = os.path.abspath(os.environ.get("COMFYUI_BASE_PATH", "/opt/ComfyUI-pre-cloned"))


def _resolve_path(requested: str) -> str:
    """Resolve a requested path and ensure it stays within BASE_PATH."""
    if not requested:
        requested = ""
    # Normalize: strip leading slash, decode any %xx, resolve symlinks
    clean = os.path.normpath(requested).lstrip("/")
    full = os.path.normpath(os.path.join(BASE_PATH, clean))
    if not full.startswith(BASE_PATH):
        raise PermissionError("Path traversal blocked")
    return full


@PromptServer.instance.routes.get("/file_explorer/list")
async def list_directory(request):
    rel = request.query.get("path", "")
    try:
        abs_path = _resolve_path(rel)
    except PermissionError:
        return web.json_response({"error": "Access denied"}, status=403)

    if not os.path.isdir(abs_path):
        return web.json_response({"error": "Directory not found"}, status=404)

    entries = []
    try:
        for name in sorted(os.listdir(abs_path)):
            full = os.path.join(abs_path, name)
            try:
                stat = os.stat(full)
                entries.append({
                    "name": name,
                    "type": "dir" if os.path.isdir(full) else "file",
                    "size": stat.st_size if os.path.isfile(full) else 0,
                    "modified": stat.st_mtime,
                })
            except OSError:
                continue
    except PermissionError:
        return web.json_response({"error": "Permission denied"}, status=403)

    # Show relative path from BASE_PATH for the breadcrumb
    display_path = os.path.relpath(abs_path, BASE_PATH)
    if display_path == ".":
        display_path = ""

    return web.json_response({
        "path": display_path,
        "entries": entries,
    })


@PromptServer.instance.routes.post("/file_explorer/upload")
async def upload_file(request):
    rel = request.query.get("path", "")
    try:
        abs_path = _resolve_path(rel)
    except PermissionError:
        return web.json_response({"error": "Access denied"}, status=403)

    if not os.path.isdir(abs_path):
        return web.json_response({"error": "Directory not found"}, status=404)

    reader = await request.multipart()
    uploaded = []
    while True:
        field = await reader.next()
        if field is None:
            break
        if field.name == "files":
            filename = field.filename
            if not filename:
                continue
            # Sanitize filename — no path separators
            filename = os.path.basename(filename)
            dest = os.path.join(abs_path, filename)
            # Overwrite protection: append suffix if exists
            if os.path.exists(dest):
                base, ext = os.path.splitext(filename)
                i = 1
                while os.path.exists(dest):
                    dest = os.path.join(abs_path, f"{base}_{i}{ext}")
                    i += 1
            with open(dest, "wb") as f:
                while True:
                    chunk = await field.read_chunk()
                    if not chunk:
                        break
                    f.write(chunk)
            uploaded.append(os.path.basename(dest))

    return web.json_response({"uploaded": uploaded})


@PromptServer.instance.routes.get("/file_explorer/download")
async def download_file(request):
    rel = request.query.get("path", "")
    try:
        abs_path = _resolve_path(rel)
    except PermissionError:
        return web.json_response({"error": "Access denied"}, status=403)

    if not os.path.isfile(abs_path):
        return web.json_response({"error": "File not found"}, status=404)

    return web.FileResponse(abs_path)


@PromptServer.instance.routes.post("/file_explorer/delete")
async def delete_item(request):
    data = await request.json()
    rel = data.get("path", "")
    try:
        abs_path = _resolve_path(rel)
    except PermissionError:
        return web.json_response({"error": "Access denied"}, status=403)

    if not os.path.exists(abs_path):
        return web.json_response({"error": "Not found"}, status=404)

    if os.path.isdir(abs_path):
        shutil.rmtree(abs_path)
    else:
        os.remove(abs_path)

    return web.json_response({"success": True})


@PromptServer.instance.routes.post("/file_explorer/mkdir")
async def make_directory(request):
    data = await request.json()
    rel_dir = data.get("dir", "")
    name = data.get("name", "").strip()
    if not name or "/" in name or "\\" in name:
        return web.json_response({"error": "Invalid folder name"}, status=400)

    try:
        abs_parent = _resolve_path(rel_dir)
    except PermissionError:
        return web.json_response({"error": "Access denied"}, status=403)

    full = os.path.join(abs_parent, name)
    try:
        os.makedirs(full, exist_ok=False)
    except FileExistsError:
        return web.json_response({"error": "Already exists"}, status=409)

    return web.json_response({"success": True, "path": name})


@PromptServer.instance.routes.post("/file_explorer/move")
async def move_item(request):
    data = await request.json()
    src_rel = data.get("src", "")
    dst_rel = data.get("dst", "")
    try:
        abs_src = _resolve_path(src_rel)
        abs_dst = _resolve_path(dst_rel)
    except PermissionError:
        return web.json_response({"error": "Access denied"}, status=403)

    if not os.path.exists(abs_src):
        return web.json_response({"error": "Source not found"}, status=404)

    # Ensure destination parent exists
    dst_parent = os.path.dirname(abs_dst)
    if not os.path.isdir(dst_parent):
        return web.json_response({"error": "Destination directory not found"}, status=404)

    shutil.move(abs_src, abs_dst)
    return web.json_response({"success": True})


@PromptServer.instance.routes.post("/file_explorer/copy")
async def copy_item(request):
    data = await request.json()
    src_rel = data.get("src", "")
    dst_rel = data.get("dst", "")
    try:
        abs_src = _resolve_path(src_rel)
        abs_dst = _resolve_path(dst_rel)
    except PermissionError:
        return web.json_response({"error": "Access denied"}, status=403)

    if not os.path.exists(abs_src):
        return web.json_response({"error": "Source not found"}, status=404)

    dst_parent = os.path.dirname(abs_dst)
    if not os.path.isdir(dst_parent):
        return web.json_response({"error": "Destination directory not found"}, status=404)

    if os.path.isdir(abs_src):
        shutil.copytree(abs_src, abs_dst)
    else:
        shutil.copy2(abs_src, abs_dst)

    return web.json_response({"success": True})


def setup():
    pass
