# ComfyUI-FileExplorer

A web-based file explorer custom node for ComfyUI. Browse, upload, copy, move, rename and delete files and folders directly from the browser — no Samba or docker cp needed.

![Explorer Preview](images/explorer-preview.png)

## Features

- Browse the entire ComfyUI directory from the browser
- Upload files (click or drag & drop)
- Create, rename, copy, move, and delete files/folders
- Breadcrumb navigation with back/forward/up
- Sort by name, size, type, or modified date
- Download files directly
- Right-click context menu
- Path traversal protection (sandboxed to ComfyUI base path)

## Installation

### Via ComfyUI Manager

Search for `ComfyUI-FileExplorer` in the Manager and install.

### Manual

1. Clone this repo into your ComfyUI `custom_nodes` directory:
   ```
   cd custom_nodes
   git clone https://github.com/Vltja/ComfyUI-FileExplorer.git
   ```
2. Restart ComfyUI

### Docker

```bash
sudo docker cp ComfyUI-FileExplorer your-container:/opt/ComfyUI-pre-cloned/custom_nodes/
sudo docker restart your-container
```

## Usage

Click the **folder icon** in the top action bar to open the File Explorer panel.

![Button in action bar](images/button-preview.png)

### API Routes

| Route | Method | Description |
|-------|--------|-------------|
| `/file_explorer/list` | GET | List directory contents |
| `/file_explorer/upload` | POST | Upload files (multipart) |
| `/file_explorer/download` | GET | Download a file |
| `/file_explorer/delete` | POST | Delete file or folder |
| `/file_explorer/mkdir` | POST | Create new folder |
| `/file_explorer/move` | POST | Move/rename file or folder |
| `/file_explorer/copy` | POST | Copy file or folder |

## Compatibility

- ComfyUI 0.15.0+ (Vue.js frontend)
