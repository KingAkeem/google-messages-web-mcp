import subprocess


def approve(recipient, message):
    try:
        result = subprocess.run(
            [
                "/usr/bin/zenity",
                "--text-info",
                "--width=560",
                "--height=400",
                "--title=Review outgoing SMS/RCS",
                "--ok-label=Send",
                f"--checkbox=Send this exact text to {recipient}",
            ],
            input=message,
            encoding="utf-8",
            timeout=90,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0
