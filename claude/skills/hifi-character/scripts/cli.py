"""cli - argument helpers shared by the Blender scripts (no bpy import, so selftest.py can test it)."""

AXIS_FLAGS = ('--forward',)


def split_argv(argv):
    """Arguments after Blender's '--', with '--forward -Y' joined into '--forward=-Y'.

    argparse reads a value that starts with '-' as a new option, so '--forward -Y'
    would fail with "expected one argument". Joining keeps the documented spelling working.
    """
    args = list(argv[argv.index('--') + 1:]) if '--' in argv else []
    out, i = [], 0
    while i < len(args):
        if args[i] in AXIS_FLAGS and i + 1 < len(args):
            out.append(f'{args[i]}={args[i + 1]}')
            i += 2
        else:
            out.append(args[i])
            i += 1
    return out
