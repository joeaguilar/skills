"""idle - run one command at idle CPU priority and pass its exit code through.

    python idle.py blender -b -t 4 char.blend -P matched_renders.py -- --out work/review/r01

Windows: IDLE_PRIORITY_CLASS. Elsewhere: nice 19. Pair it with `blender -t 4` and run one
Blender job at a time: several heavy renders at once starve the machine and run out of memory.
"""
import os
import subprocess
import sys

if __name__ == '__main__':
    cmd = sys.argv[1:]
    if cmd and cmd[0] == '--':
        cmd = cmd[1:]
    if not cmd:
        raise SystemExit('usage: idle.py <command> [args...]')
    if os.name == 'nt':
        code = subprocess.call(cmd, creationflags=0x00000040)
    else:
        code = subprocess.call(cmd, preexec_fn=lambda: os.setpriority(os.PRIO_PROCESS, 0, 19))
    sys.exit(code)
