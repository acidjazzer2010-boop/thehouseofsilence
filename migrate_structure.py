import shutil
from pathlib import Path

MOVES = {
    "title.jpg": "assets/images/title.jpg",
    "Taperoom.jpg": "assets/images/Taperoom.jpg",
    "Gallery.jpg": "assets/images/Gallery.jpg",
    "attic.jpg": "assets/images/attic.jpg",
    "Surgeryroom.jpg": "assets/images/Surgeryroom.jpg",
    "Bunker.jpg": "assets/images/Bunker.jpg",
    "Archive_secret1.jpg": "assets/images/Archive_secret1.jpg",
    "Furnace_secret1.jpg": "assets/images/Furnace_secret1.jpg",
    "Furnace_secret2.jpg": "assets/images/Furnace_secret2.jpg",
    "Gorechamber_secret1.jpg": "assets/images/Gorechamber_secret1.jpg",
    "Gorechamber_secret2.jpg": "assets/images/Gorechamber_secret2.jpg",
    "Mirroroom_secret1.jpg": "assets/images/Mirroroom_secret1.jpg",
    "assets/1000405137.jpg": "assets/images/1000405137.jpg",
    "1000405137.jpg": "assets/images/1000405137.jpg",
    "preloader.mp4": "assets/video/preloader.mp4",
    "tape.mp4": "assets/video/tape.mp4",
    "Chamber_cutscene.mp4": "assets/video/Chamber_cutscene.mp4",
    "assets/1000405140.mp4": "assets/video/1000405140.mp4",
    "1000405140.mp4": "assets/video/1000405140.mp4",
    "Abandoned Victims.ogg": "assets/audio/Abandoned Victims.ogg",
    "Abandoned Victims.mp3": "assets/audio/Abandoned Victims.mp3",
    "psycho.ogg": "assets/audio/psycho.ogg",
    "psycho.mp3": "assets/audio/psycho.mp3",
    "whispers1.ogg": "assets/audio/whispers1.ogg",
    "whispers2.ogg": "assets/audio/whispers2.ogg",
    "whispers3.ogg": "assets/audio/whispers3.ogg",
    "poem.ogg": "assets/audio/poem.ogg",
    "styles.css": "src/styles.css",
    "game.js": "src/game.js",
}

def main():
    root = Path(".").resolve()
    moved = 0
    for src_rel, dst_rel in MOVES.items():
        if src_rel == dst_rel:
            continue
        src = root / src_rel
        dst = root / dst_rel
        if src.exists() and src.is_file():
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(src), str(dst))
            moved += 1
            print(f"Moved: {src_rel} -> {dst_rel}")
    print(f"Total files moved: {moved}")

if __name__ == "__main__":
    main()
