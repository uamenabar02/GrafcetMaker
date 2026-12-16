"""Create Desktop/GrafcetMaker.lnk -> release/win-unpacked/GrafcetMaker.exe with build/icon.ico."""
import os
import sys
import win32com.client

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
target = sys.argv[1] if len(sys.argv) > 1 else os.path.join(root, "release", "win-unpacked", "GrafcetMaker.exe")
icon = os.path.join(root, "build", "icon.ico")
desktop = os.path.join(os.path.expanduser("~"), "Desktop")
link_path = os.path.join(desktop, "GrafcetMaker.lnk")

shell = win32com.client.Dispatch("WScript.Shell")
shortcut = shell.CreateShortcut(link_path)
shortcut.TargetPath = target
shortcut.WorkingDirectory = os.path.dirname(target)
shortcut.IconLocation = f"{icon},0"
shortcut.Description = "GrafcetMaker — GRAFCET editor (IEC 60848)"
shortcut.Save()
print(f"created {link_path} size={os.path.getsize(link_path)}")
