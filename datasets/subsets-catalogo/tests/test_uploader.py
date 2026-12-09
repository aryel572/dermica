import contextlib
import importlib.util
import io
import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "subir_a_hf.py"


class CommitOperationAdd:
    def __init__(self, **kwargs):
        self.__dict__.update(kwargs)


fake_hub = types.ModuleType("huggingface_hub")
fake_hub.CommitOperationAdd = CommitOperationAdd
fake_hub.HfApi = object
fake_hub.hf_hub_download = lambda **kwargs: None
sys.modules.setdefault("huggingface_hub", fake_hub)
spec = importlib.util.spec_from_file_location("dermica_subsets_uploader", SCRIPT)
uploader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(uploader)


def make_subset(parent, subset_id):
    subset = Path(parent) / subset_id
    subset.mkdir(parents=True)
    truth = {}
    for index in range(15):
        name = f"ISIC_{index:03d}.jpg"
        (subset / name).write_bytes(f"image-{index}".encode())
        truth[name] = "BCC" if index % 2 == 0 else "NO_BCC"
    (subset / "ground_truth.json").write_text(json.dumps(truth), encoding="utf-8")
    return subset


def make_group(root, group, flat=False):
    start, end = uploader.GROUP_RANGES[group]
    parent = Path(root) if flat else Path(root) / group
    for number in range(start, end + 1):
        make_subset(parent, f"subset_{number:03d}")


class UploaderTests(unittest.TestCase):
    def test_flat_and_grouped_layouts_map_ids_by_official_range(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            make_subset(root, "subset_001")
            flat, operations = uploader.build_plan(root, limit=1, groups=("EXPERIMENTAL",))
            self.assertEqual(flat["groups"]["EXPERIMENTAL"]["subsets"][0]["id"], "subset_001")
            self.assertEqual(len(operations), 16)

            grouped_root = root / "grouped"
            make_subset(grouped_root / "CONTROL", "subset_031")
            grouped, _ = uploader.build_plan(grouped_root, limit=1, groups=("CONTROL",))
            self.assertEqual(grouped["groups"]["CONTROL"]["subsets"][0]["id"], "subset_031")

    def test_cli_dry_run_supports_flat_layout_and_one_selected_group(self):
        with tempfile.TemporaryDirectory() as temp:
            make_subset(temp, "subset_031")
            output = io.StringIO()
            with patch.object(sys, "argv", [str(SCRIPT), "--source", temp, "--groups", "CONTROL", "--limit", "1", "--dry-run"]):
                with contextlib.redirect_stdout(output):
                    uploader.main()
            self.assertIn("subsets: 1 | imágenes: 15", output.getvalue())

    def test_full_group_dry_run_accepts_both_layouts(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            flat = root / "flat"
            grouped = root / "grouped"
            make_group(flat, "CONTROL", flat=True)
            make_group(grouped, "EXPERIMENTAL")
            for source, group in ((flat, "CONTROL"), (grouped, "EXPERIMENTAL")):
                output = io.StringIO()
                with patch.object(sys, "argv", [str(SCRIPT), "--source", str(source), "--groups", group, "--dry-run"]):
                    with contextlib.redirect_stdout(output):
                        uploader.main()
                self.assertIn("subsets: 30 | imágenes: 450", output.getvalue())

    def test_incremental_manifest_preserves_other_complete_group(self):
        exp_ids = uploader.EXPECTED_IDS["EXPERIMENTAL"]
        control_ids = uploader.EXPECTED_IDS["CONTROL"]
        existing = {"revision": "keep", "groups": {
            "EXPERIMENTAL": {"subsets": [{"id": item} for item in exp_ids]},
            "CONTROL": {"subsets": [{"id": item} for item in control_ids]},
        }}
        update = {"groups": {"EXPERIMENTAL": {"subsets": [{"id": item, "new": True} for item in exp_ids]}}}
        merged = uploader.merge_group_manifest(existing, update, ("EXPERIMENTAL",))
        self.assertEqual(merged["revision"], "keep")
        self.assertEqual(merged["groups"]["CONTROL"], existing["groups"]["CONTROL"])
        self.assertTrue(all(item.get("new") for item in merged["groups"]["EXPERIMENTAL"]["subsets"]))

    def test_rejects_duplicate_wrong_group_and_out_of_range_ids(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with self.assertRaisesRegex(ValueError, "duplicate subset ID"):
                uploader.validate_discovered_ids([("EXPERIMENTAL", root / "subset_001"), ("EXPERIMENTAL", root / "subset_001")])
            make_subset(root / "CONTROL", "subset_001")
            with self.assertRaisesRegex(ValueError, "belongs to EXPERIMENTAL"):
                uploader.discover_subsets(root)
        self.assertIsNone(uploader.group_for_id("subset_061"))
        self.assertIsNone(uploader.group_for_id("subset_xxx"))


if __name__ == "__main__":
    unittest.main()
