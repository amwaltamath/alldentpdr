#!/usr/bin/env python3
"""Selection rules for the Codemagic iOS App Store profile."""

from __future__ import annotations

import plistlib
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import select_ios_app_store_profile as selector  # noqa: E402

TEAM = "759M9M349J"
BUNDLE = "com.alldentpdr.app"
EXPECTED = f"{TEAM}.{BUNDLE}"
NOW = datetime(2026, 12, 16, tzinfo=timezone.utc)


def profile(
    name: str,
    application_id: str,
    *,
    kind: str = "app-store",
    expires: datetime | None = None,
    uuid: str = "11111111-1111-1111-1111-111111111111",
    platform: list[str] | None = None,
    path: str = "/tmp/profile.mobileprovision",
) -> selector.InstalledProfile:
    entitlements = {"application-identifier": application_id}
    plist: dict = {
        "Name": name,
        "UUID": uuid,
        "TeamIdentifier": [application_id.split(".", 1)[0]],
        "Entitlements": entitlements,
        "ExpirationDate": expires or (NOW + timedelta(days=365)),
    }
    if platform is not None:
        plist["Platform"] = platform
    if kind == "app-store":
        entitlements["beta-reports-active"] = True
    elif kind == "development":
        entitlements["get-task-allow"] = True
        plist["ProvisionedDevices"] = ["device"]
    elif kind == "ad-hoc":
        plist["ProvisionedDevices"] = ["device"]
    elif kind == "enterprise":
        entitlements["beta-reports-active"] = True
        plist["ProvisionsAllDevices"] = True
    else:
        raise AssertionError(kind)
    return selector.InstalledProfile(path=Path(path), plist=plist)


class ChooseProfileTests(unittest.TestCase):
    def test_skips_other_app_even_when_it_sorts_first(self):
        quick_tow = profile(
            "Quick Tow Go",
            "759M9M349J.com.quicktowgo.app",
            uuid="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            path="/profiles/a-quick-tow.mobileprovision",
        )
        alldent = profile(
            "Whatever Apple Named It",
            EXPECTED,
            uuid="zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz",
            path="/profiles/z-alldent.mobileprovision",
        )
        chosen = selector.choose_profile(
            [quick_tow, alldent],
            team_id=TEAM,
            bundle_id=BUNDLE,
            now=NOW,
        )
        self.assertEqual(chosen.path, alldent.path)
        self.assertEqual(chosen.name, "Whatever Apple Named It")

    def test_uses_matching_profile_even_if_its_name_is_quick_tow_go(self):
        # Name is not the selector. A misnamed file still matches on the
        # application-identifier, which is the only identifier we can verify.
        misnamed = profile("Quick Tow Go", EXPECTED)
        chosen = selector.choose_profile([misnamed], team_id=TEAM, bundle_id=BUNDLE, now=NOW)
        self.assertEqual(chosen.name, "Quick Tow Go")

    def test_rejects_adhoc_development_enterprise_and_wildcard(self):
        installed = [
            profile("Ad Hoc", EXPECTED, kind="ad-hoc", uuid="00000000-0000-0000-0000-000000000001"),
            profile("Dev", EXPECTED, kind="development", uuid="00000000-0000-0000-0000-000000000002"),
            profile("In House", EXPECTED, kind="enterprise", uuid="00000000-0000-0000-0000-000000000003"),
            profile(
                "Wildcard",
                f"{TEAM}.com.alldentpdr.*",
                uuid="00000000-0000-0000-0000-000000000004",
            ),
        ]
        with self.assertRaises(selector.ProfileSelectionError) as raised:
            selector.choose_profile(installed, team_id=TEAM, bundle_id=BUNDLE, now=NOW)
        message = str(raised.exception)
        self.assertIn(EXPECTED, message)
        self.assertIn("Ad Hoc", message)
        self.assertIn("kind=ad-hoc", message)
        self.assertIn("kind=development", message)
        self.assertIn("kind=enterprise", message)
        self.assertIn("com.alldentpdr.*", message)

    def test_prefers_latest_unexpired_profile(self):
        older = profile(
            "Older",
            EXPECTED,
            uuid="00000000-0000-0000-0000-000000000010",
            expires=NOW + timedelta(days=10),
            path="/profiles/older.mobileprovision",
        )
        newer = profile(
            "Newer",
            EXPECTED,
            uuid="00000000-0000-0000-0000-000000000011",
            expires=NOW + timedelta(days=400),
            path="/profiles/newer.mobileprovision",
        )
        expired = profile(
            "Expired",
            EXPECTED,
            uuid="00000000-0000-0000-0000-000000000012",
            expires=NOW - timedelta(days=1),
            path="/profiles/expired.mobileprovision",
        )
        chosen = selector.choose_profile(
            [older, expired, newer],
            team_id=TEAM,
            bundle_id=BUNDLE,
            now=NOW,
        )
        self.assertEqual(chosen.name, "Newer")

    def test_expired_only_fails(self):
        expired = profile("Stale", EXPECTED, expires=NOW - timedelta(seconds=1))
        with self.assertRaises(selector.ProfileSelectionError) as raised:
            selector.choose_profile([expired], team_id=TEAM, bundle_id=BUNDLE, now=NOW)
        self.assertIn("none are still valid", str(raised.exception))

    def test_wrong_profile_only_names_what_was_installed(self):
        quick_tow = profile("Quick Tow Go", "759M9M349J.com.quicktowgo.app")
        with self.assertRaises(selector.ProfileSelectionError) as raised:
            selector.choose_profile([quick_tow], team_id=TEAM, bundle_id=BUNDLE, now=NOW)
        message = str(raised.exception)
        self.assertIn("Quick Tow Go", message)
        self.assertIn("com.quicktowgo.app", message)
        self.assertIn("Codemagic code signing identities", message)

    def test_non_ios_platform_is_ignored(self):
        mac = profile("Mac", EXPECTED, platform=["OSX"])
        with self.assertRaises(selector.ProfileSelectionError):
            selector.choose_profile([mac], team_id=TEAM, bundle_id=BUNDLE, now=NOW)


class CliTests(unittest.TestCase):
    def test_cli_selects_matching_file_not_the_first(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            write_signed_profile(
                directory,
                "a-first.mobileprovision",
                signed_plist("Quick Tow Go", "759M9M349J.com.quicktowgo.app", "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"),
            )
            match = write_signed_profile(
                directory,
                "z-match.mobileprovision",
                signed_plist("Stored Name", EXPECTED, "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"),
            )
            env_file = directory / "env"
            proc = subprocess.run(
                [
                    sys.executable,
                    str(ROOT / "scripts" / "select_ios_app_store_profile.py"),
                    "--bundle-id",
                    BUNDLE,
                    "--team-id",
                    TEAM,
                    "--profiles-dir",
                    str(directory),
                    "--env-file",
                    str(env_file),
                ],
                check=False,
                capture_output=True,
                text=True,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertEqual(proc.stdout.strip(), str(match.resolve()))
            self.assertNotIn("\n", proc.stdout.strip())
            self.assertIn("name='Quick Tow Go'", proc.stderr)
            self.assertEqual(
                env_file.read_text(encoding="utf-8"),
                "PROFILE_NAME=Stored Name\nPROFILE_UUID=bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb\n",
            )

    def test_cli_fails_when_only_other_app_is_installed(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            write_signed_profile(
                directory,
                "only.mobileprovision",
                signed_plist("Quick Tow Go", "759M9M349J.com.quicktowgo.app", "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"),
            )
            proc = subprocess.run(
                [
                    sys.executable,
                    str(ROOT / "scripts" / "select_ios_app_store_profile.py"),
                    "--bundle-id",
                    BUNDLE,
                    "--team-id",
                    TEAM,
                    "--profiles-dir",
                    str(directory),
                ],
                check=False,
                capture_output=True,
                text=True,
            )
            self.assertEqual(proc.returncode, 1)
            self.assertEqual(proc.stdout, "")
            self.assertIn("Quick Tow Go", proc.stderr)
            self.assertIn(EXPECTED, proc.stderr)


class WorkflowTests(unittest.TestCase):
    def test_archive_does_not_pass_signing_settings_to_xcodebuild(self):
        text = (ROOT / "codemagic.yaml").read_text(encoding="utf-8")
        archive = text.split("- name: Xcode archive", 1)[1].split("- name: Export IPA", 1)[0]
        command = archive.split("xcodebuild", 1)[1]
        for flag in (
            "CODE_SIGN_STYLE",
            "CODE_SIGN_IDENTITY",
            "PROVISIONING_PROFILE",
            "DEVELOPMENT_TEAM",
        ):
            self.assertNotIn(flag, command, flag)
        self.assertIn("xcodebuild", archive)
        self.assertIn("-scheme App", archive)
        self.assertIn("xcode-project use-profiles", text)
        self.assertIn("--project ios/App/App.xcodeproj", text)
        self.assertIn("--archive-method app-store", text)
        self.assertNotIn("head -1", text)
        export = text.split("- name: Export IPA", 1)[1].split("artifacts:", 1)[0]
        self.assertIn("<string>app-store-connect</string>", export)
        self.assertIn("<string>manual</string>", export)
        self.assertIn("${CM_IOS_BUNDLE_ID}", export)
        self.assertIn("${PROFILE_NAME}", export)
        self.assertIn("submit_to_testflight: true", text)


def signed_plist(name: str, application_id: str, uuid: str) -> dict:
    return {
        "Name": name,
        "UUID": uuid,
        "TeamIdentifier": [application_id.split(".", 1)[0]],
        "Platform": ["iOS"],
        "ExpirationDate": NOW + timedelta(days=200),
        "Entitlements": {
            "application-identifier": application_id,
            "beta-reports-active": True,
        },
    }


def write_signed_profile(directory: Path, filename: str, payload: dict) -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    plist_path = directory / f"{filename}.plist"
    with plist_path.open("wb") as handle:
        plistlib.dump(payload, handle)
    cert = directory / "cert.pem"
    key = directory / "key.pem"
    if not cert.exists():
        subprocess.check_call(
            [
                "openssl",
                "req",
                "-x509",
                "-newkey",
                "rsa:2048",
                "-keyout",
                str(key),
                "-out",
                str(cert),
                "-days",
                "1",
                "-nodes",
                "-subj",
                "/CN=profile-test",
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    dest = directory / filename
    subprocess.check_call(
        [
            "openssl",
            "smime",
            "-sign",
            "-in",
            str(plist_path),
            "-signer",
            str(cert),
            "-inkey",
            str(key),
            "-outform",
            "DER",
            "-nodetach",
            "-out",
            str(dest),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return dest


if __name__ == "__main__":
    unittest.main()
