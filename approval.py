import subprocess


def approve(recipient, message, transport="SMS/RCS"):
    try:
        result = subprocess.run(
            [
                "/usr/bin/zenity",
                "--text-info",
                "--width=560",
                "--height=400",
                f"--title=Review outgoing text ({transport})",
                "--ok-label=Send",
                f"--checkbox=Send this exact text to {recipient}",
            ],
            input=message,
            encoding="utf-8",
            timeout=55,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0
