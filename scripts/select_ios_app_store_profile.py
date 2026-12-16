#!/usr/bin/env python3
"""Choose the App Store provisioning profile for one iOS bundle id.

Codemagic installs every fetched profile under the provisioning-profiles
directories. The iOS workflow used to pass the first file's name and UUID to
`xcodebuild archive`, and Xcode applies those command-line settings to every
target, including CocoaPods. This script prints the path of the App Store
profile whose application-identifier is exactly ``<team id>.<bundle id>``.

App Store is recognized the same way Codemagic's ``xcode-project use-profiles
--archive-method app-store`` does: the profile has a true ``beta-reports-active``
entitlement and does not set ``ProvisionsAllDevices``. The profile's Name is
read from the file. It is never guessed.
"""

from __future__ import annotations

import argparse
import plistlib
import subprocess
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path


class ProfileSelectionError(Exception):
    pass


@dataclass(frozen=True)
class InstalledProfile:
    path: Path
    plist: dict

    @property
    def name(self) -> str:
        value = self.plist.get("Name")
        return value if isinstance(value, str) else ""

    @property
    def uuid(self) -> str:
        value = self.plist.get("UUID")
        return value if isinstance(value, str) else ""


def default_profile_dirs() -> list[Path]:
    home = Path.home()
    # Codemagic's ios_signing step still installs into the legacy directory.
    # Xcode 16 also reads the UserData directory. Search both.
    return [
        home / "Library" / "MobileDevice" / "Provisioning Profiles",
        home / "Library" / "Developer" / "Xcode" / "UserData" / "Provisioning Profiles",
    ]


def application_identifier(plist: dict) -> str:
    entitlements = plist.get("Entitlements") or {}
    if not isinstance(entitlements, dict):
        return ""
    for key, value in entitlements.items():
        if "application-identifier" not in key:
            continue
        if "associated-application-identifier" in key:
            continue
        if isinstance(value, str):
            return value
    return ""


def has_beta_reports(plist: dict) -> bool:
    entitlements = plist.get("Entitlements") or {}
    if not isinstance(entitlements, dict):
        return False
    for key, value in entitlements.items():
        if "beta-reports-active" in key:
            return bool(value)
    return False


def is_app_store_profile(plist: dict) -> bool:
    """Match ArchiveMethod.from_profiles for a single profile.

    Enterprise (ProvisionsAllDevices) is classified first. Otherwise a true
    beta-reports-active entitlement means App Store. Ad Hoc and Development
    profiles do not have that entitlement.
    """
    if plist.get("ProvisionsAllDevices"):
        return False
    return has_beta_reports(plist)


def profile_kind(plist: dict) -> str:
    if plist.get("ProvisionsAllDevices"):
        return "enterprise"
    if has_beta_reports(plist):
        return "app-store"
    entitlements = plist.get("Entitlements") or {}
    if isinstance(entitlements, dict) and entitlements.get("get-task-allow"):
        return "development"
    if "ProvisionedDevices" in plist:
        return "ad-hoc"
    return "unknown"


def expiration(plist: dict) -> datetime | None:
    value = plist.get("ExpirationDate")
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def is_ios_profile(plist: dict) -> bool:
    platform = plist.get("Platform")
    if platform is None:
        return True
    if isinstance(platform, str):
        return platform.lower() == "ios"
    if isinstance(platform, list):
        return any(isinstance(item, str) and item.lower() == "ios" for item in platform)
    return False


def expected_application_identifier(team_id: str, bundle_id: str) -> str:
    return f"{team_id}.{bundle_id}"


def choose_profile(
    installed: list[InstalledProfile],
    *,
    team_id: str,
    bundle_id: str,
    now: datetime,
    searched: list[Path] | None = None,
) -> InstalledProfile:
    expected = expected_application_identifier(team_id, bundle_id)
    matches: list[InstalledProfile] = []
    for profile in installed:
        plist = profile.plist
        if application_identifier(plist) != expected:
            continue
        team_ids = plist.get("TeamIdentifier") or []
        if isinstance(team_ids, list) and team_ids and team_id not in team_ids:
            continue
        if not is_ios_profile(plist):
            continue
        if not is_app_store_profile(plist):
            continue
        matches.append(profile)

    if not matches:
        raise ProfileSelectionError(
            _no_match_message(
                installed,
                expected,
                team_id,
                bundle_id,
                searched if searched is not None else default_profile_dirs(),
            )
        )

    def sort_key(profile: InstalledProfile) -> tuple:
        exp = expiration(profile.plist)
        return (exp or datetime.min.replace(tzinfo=timezone.utc), str(profile.path))

    unexpired = [profile for profile in matches if _is_unexpired(profile, now)]
    if not unexpired:
        details = "\n".join(
            f"  - {profile.name!r} uuid={profile.uuid} expired={_format_time(expiration(profile.plist))}"
            for profile in sorted(matches, key=sort_key)
        )
        raise ProfileSelectionError(
            "App Store profile(s) for "
            f"{expected} are installed, but none are still valid:\n{details}"
        )

    chosen = max(unexpired, key=sort_key)
    if len(unexpired) > 1:
        others = [profile for profile in unexpired if profile.path != chosen.path]
        other_lines = "\n".join(
            f"  - {profile.name!r} uuid={profile.uuid} expires={_format_time(expiration(profile.plist))}"
            for profile in others
        )
        log(
            f"Multiple unexpired App Store profiles match {expected}. "
            f"Using {chosen.name!r} (uuid={chosen.uuid}, "
            f"expires={_format_time(expiration(chosen.plist))}), the latest expiration.\n"
            f"{other_lines}"
        )
    return chosen


def decode_profile(path: Path) -> dict:
    errors: list[str] = []
    commands = (
        ["security", "cms", "-D", "-i", str(path)],
        ["openssl", "smime", "-inform", "der", "-verify", "-noverify", "-in", str(path)],
    )
    for cmd in commands:
        try:
            raw = subprocess.check_output(cmd, stderr=subprocess.PIPE)
        except FileNotFoundError:
            errors.append(f"{cmd[0]} is not installed")
            continue
        except subprocess.CalledProcessError as exc:
            detail = exc.stderr.decode("utf-8", "replace").strip()
            errors.append(detail or f"{cmd[0]} exited {exc.returncode}")
            continue
        try:
            plist = plistlib.loads(raw)
        except Exception as exc:
            errors.append(f"{cmd[0]} output is not a plist: {exc}")
            continue
        if not isinstance(plist, dict):
            errors.append(f"{cmd[0]} plist root is not a dictionary")
            continue
        return plist
    raise ProfileSelectionError(
        f"Could not read provisioning profile {path}:\n" + "\n".join(errors)
    )


def load_profiles(directories: list[Path]) -> list[InstalledProfile]:
    found: list[InstalledProfile] = []
    seen_uuids: set[str] = set()
    for directory in directories:
        if not directory.is_dir():
            continue
        paths = sorted(
            path
            for path in directory.iterdir()
            if path.suffix in {".mobileprovision", ".provisionprofile"} and path.is_file()
        )
        for path in paths:
            plist = decode_profile(path)
            uuid = plist.get("UUID")
            if isinstance(uuid, str) and uuid in seen_uuids:
                continue
            if isinstance(uuid, str):
                seen_uuids.add(uuid)
            found.append(InstalledProfile(path=path, plist=plist))
    return found


def append_env(env_file: Path, key: str, value: str) -> None:
    if "\n" in value or "\r" in value:
        raise ProfileSelectionError(f"{key} contains a newline, which CM_ENV cannot store.")
    with env_file.open("a", encoding="utf-8") as handle:
        # Codemagic keeps the full value after the first "=". The previous
        # workflow wrote PROFILE_NAME the same way, including names with spaces.
        handle.write(f"{key}={value}\n")


def format_installed(profile: InstalledProfile) -> str:
    exp = expiration(profile.plist)
    expired = "unknown" if exp is None else str(exp <= datetime.now(timezone.utc)).lower()
    return (
        f"  - name={profile.name!r} uuid={profile.uuid or 'unknown'} "
        f"application-identifier={application_identifier(profile.plist)!r} "
        f"kind={profile_kind(profile.plist)} expired={expired}"
    )


def log(message: str) -> None:
    print(message, file=sys.stderr)


def _is_unexpired(profile: InstalledProfile, now: datetime) -> bool:
    exp = expiration(profile.plist)
    if exp is None:
        return False
    return exp > now


def _format_time(value: datetime | None) -> str:
    if value is None:
        return "missing"
    return value.strftime("%Y-%m-%dT%H:%M:%SZ")


def _no_match_message(
    installed: list[InstalledProfile],
    expected: str,
    team_id: str,
    bundle_id: str,
    searched: list[Path],
) -> str:
    if installed:
        listing = "\n".join(format_installed(profile) for profile in installed)
    else:
        listing = "  (none)"
    searched_lines = "\n".join(f"  - {directory}" for directory in searched)
    return (
        f"No unexpired App Store provisioning profile for {expected} is installed.\n"
        "An App Store profile has beta-reports-active set and does not set "
        "ProvisionsAllDevices. Ad Hoc, Development, and Enterprise profiles are ignored, "
        "as is any profile for a different bundle id.\n"
        f"Installed profiles:\n{listing}\n"
        f"Directories searched:\n{searched_lines}\n"
        f"Codemagic ios_signing fetches distribution_type app_store for bundle id {bundle_id} "
        f"(team {team_id}). If the installed profile belongs to another app, replace it in "
        "Codemagic code signing identities. This repository cannot install that profile."
    )


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle-id", required=True)
    parser.add_argument("--team-id", required=True)
    parser.add_argument(
        "--env-file",
        type=Path,
        help="Append PROFILE_NAME and PROFILE_UUID for later Codemagic scripts.",
    )
    parser.add_argument(
        "--profiles-dir",
        action="append",
        type=Path,
        help="Directory of .mobileprovision files. Repeatable. Defaults to the Codemagic and Xcode locations.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    directories = list(args.profiles_dir) if args.profiles_dir else default_profile_dirs()
    try:
        installed = load_profiles(directories)
        chosen = choose_profile(
            installed,
            team_id=args.team_id,
            bundle_id=args.bundle_id,
            now=datetime.now(timezone.utc),
            searched=directories,
        )
        for profile in installed:
            log(format_installed(profile).rstrip())
        if not chosen.name or not chosen.uuid:
            raise ProfileSelectionError(
                f"Profile {chosen.path} is missing Name or UUID, so export cannot refer to it."
            )
        if args.env_file is not None:
            append_env(args.env_file, "PROFILE_NAME", chosen.name)
            append_env(args.env_file, "PROFILE_UUID", chosen.uuid)
        log(
            f"Selected App Store profile {chosen.name!r} "
            f"(uuid={chosen.uuid}) for {expected_application_identifier(args.team_id, args.bundle_id)}"
        )
    except ProfileSelectionError as exc:
        log(str(exc))
        return 1
    # stdout is only the path. The Codemagic script captures it.
    print(chosen.path.resolve())
    return 0


if __name__ == "__main__":
    sys.exit(main())
