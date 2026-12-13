"""Copy a small allowlist of local example assets. Never write to the source projects."""
from pathlib import Path
from shutil import copyfile

HERE = Path(__file__).resolve().parent
PROJECTS = HERE.parents[2]
FARE = PROJECTS / "zombeats/LastFareCampaign"
TICKET = FARE / "evidence/P01-8f2d3ca946"
GAME = PROJECTS / "fight_for_sandusky"

FILES = [
    *(FARE / "production/web" / name for name in ("cover.png", "skull.svg")),
    TICKET / "captures/infected-ticket.png",
    TICKET / "menus/resume-1-roosevelt.png",
    TICKET / "captures/replace.png",
    *(GAME / "assets" / name for name in (
        "title-art.png", "Bungee-Regular.ttf", "Bungee-OFL.txt", "favicon.svg")),
    *(GAME / "artifacts" / name for name in (
        "map-break-in.png", "map-sycamore-solo-escaped.png", "map-sycamore-coop-inside.png",
        "chain-1440.png", "broadcast-1366-coop-title.png", "photo-solo-photo.png",
        "biscuit-solo-safe.png")),
]

if __name__ == "__main__":
    for source in FILES:
        if not source.is_file():
            raise FileNotFoundError(source)
    media = HERE / "media"
    media.mkdir(exist_ok=True)
    for source in FILES:
        copyfile(source, media / source.name)
    print(f"Copied {len(FILES)} reference files to {media}")
