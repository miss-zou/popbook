from __future__ import annotations

import json
import unittest
from pathlib import Path

from server.btp_schema import btp_cache_key, validate_btp_bundle, validate_trusted_btp_bundle

ROOT = Path(__file__).resolve().parent.parent
FIXTURES = ROOT / "contracts/btp_v3_1/fixtures"


class BtpSchemaTests(unittest.TestCase):
    def test_shared_fixtures(self) -> None:
        names = sorted(FIXTURES.glob("*.json"))
        self.assertGreaterEqual(len([p for p in names if p.name.startswith("valid_")]), 2)
        self.assertGreaterEqual(len([p for p in names if p.name.startswith("invalid_")]), 10)
        for path in names:
            with self.subTest(path=path.name):
                fixture = json.loads(path.read_text())
                result = validate_btp_bundle(fixture["input"])
                self.assertEqual(result["valid"], fixture["expected"]["valid"])
                if not result["valid"]:
                    self.assertEqual(result["errorCode"], fixture["expected"]["errorCode"])
                if "trusted" in fixture:
                    trusted = validate_trusted_btp_bundle(fixture["input"], lambda _: True, fixture["trusted"]["nowMs"])
                    self.assertEqual(trusted["valid"], fixture["trusted"]["valid"])
                    if not trusted["valid"]:
                        self.assertEqual(trusted["errorCode"], fixture["trusted"]["errorCode"])

    def test_v1_fails_closed_at_v31_boundary(self) -> None:
        v1 = json.loads((ROOT / "public/av_lessons/chicken_rabbit_av_v1.json").read_text())
        self.assertEqual(validate_btp_bundle(v1)["errorCode"], "MISSING_REQUIRED_FIELD")

    def test_cache_key_fixed_vector(self) -> None:
        vector = {
            "problemHash": "abc123", "modelVersion": "model-1", "promptVersion": "prompt-2",
            "protocolVersion": "btp.v3.1", "validatorVersion": "validator-7",
        }
        self.assertEqual(btp_cache_key(vector), "9f523009ce7fd215d60a325a38aff4e87195b407b6c2d1d438dfe7e0bf57dd62")
        with self.assertRaises(ValueError):
            btp_cache_key({**vector, "validatorVersion": ""})

    def test_trusted_signature_verifier(self) -> None:
        fixture = json.loads((FIXTURES / "valid_tier1.json").read_text())
        self.assertEqual(
            validate_btp_bundle(fixture["input"], verify_signature=lambda _: False)["errorCode"],
            "INVALID_SIGNATURE",
        )
        def unavailable(_: dict) -> bool:
            raise RuntimeError("verifier unavailable")
        self.assertEqual(
            validate_btp_bundle(fixture["input"], verify_signature=unavailable)["errorCode"],
            "INVALID_SIGNATURE",
        )

    @staticmethod
    def _base() -> dict:
        return json.loads((FIXTURES / "valid_tier1.json").read_text())["input"]

    def test_extreme_nesting_is_deterministic(self) -> None:
        for depth in (33, 400, 20000):
            value = self._base()
            node: dict = {"leaf": 1}
            for _ in range(depth):
                node = {"child": node}
            value["sceneArtifact"]["sceneTree"] = node
            self.assertEqual(validate_btp_bundle(value)["errorCode"], "INVALID_FIELD_VALUE")
            self.assertEqual(validate_trusted_btp_bundle(value, lambda _: True, 1)["errorCode"], "INVALID_FIELD_VALUE")
        cyclic = self._base()
        cyclic["self"] = cyclic
        self.assertEqual(validate_btp_bundle(cyclic)["errorCode"], "INVALID_FIELD_VALUE")

    def test_nonfinite_surrogate_and_trailing_newline(self) -> None:
        for bad in (float("nan"), float("inf"), float("-inf")):
            value = self._base()
            value["alignedAudio"]["sampleRate"] = bad
            self.assertEqual(validate_btp_bundle(value)["errorCode"], "INVALID_FIELD_VALUE")
        value = self._base()
        value["problemSpec"]["statementText"] = "a\ud800"
        self.assertEqual(validate_btp_bundle(value)["errorCode"], "INVALID_FIELD_VALUE")
        value = self._base()
        value["verifiedSolution"]["solutionHash"] += "\n"
        self.assertEqual(validate_btp_bundle(value)["errorCode"], "INVALID_FIELD_VALUE")
        value = self._base()
        value["approvedArtifact"]["signature"] += "\n"
        self.assertEqual(validate_btp_bundle(value)["errorCode"], "INVALID_SIGNATURE")

    def test_cache_key_rejects_lone_surrogate(self) -> None:
        vector = {
            "problemHash": "abc123", "modelVersion": "m\ud800", "promptVersion": "prompt-2",
            "protocolVersion": "btp.v3.1", "validatorVersion": "validator-7",
        }
        with self.assertRaises(ValueError):
            btp_cache_key(vector)

    def test_trusted_layer_requires_verifier_and_strict_true(self) -> None:
        value = self._base()
        self.assertEqual(validate_trusted_btp_bundle(value, None, 1)["errorCode"], "INVALID_SIGNATURE")
        self.assertEqual(validate_trusted_btp_bundle(value, lambda _: False, 1)["errorCode"], "INVALID_SIGNATURE")
        self.assertEqual(validate_trusted_btp_bundle(value, lambda _: 1, 1)["errorCode"], "INVALID_SIGNATURE")
        def unavailable(_: dict) -> bool:
            raise RuntimeError("down")
        self.assertEqual(validate_trusted_btp_bundle(value, unavailable, 1)["errorCode"], "INVALID_SIGNATURE")
        self.assertTrue(validate_trusted_btp_bundle(value, lambda _: True, 1)["valid"])
        self.assertEqual(validate_trusted_btp_bundle(value, lambda _: True, 4102444800000)["errorCode"], "ARTIFACT_EXPIRED")
        self.assertEqual(validate_trusted_btp_bundle(value, lambda _: True, float("nan"))["errorCode"], "ARTIFACT_EXPIRED")
        value["verifiedSolution"]["status"] = "rejected"
        self.assertTrue(validate_btp_bundle(value)["valid"])
        self.assertEqual(validate_trusted_btp_bundle(value, lambda _: True, 1)["errorCode"], "SOLUTION_NOT_VERIFIED")

    def test_prototype_named_keys_are_unknown_fields(self) -> None:
        for key in ("constructor", "toString", "valueOf", "hasOwnProperty", "__proto__", "isPrototypeOf", "prototype"):
            for where in ((), ("sceneArtifact",), ("verifiedSolution", "finalAnswer"), ("problemSpec", "sourceImage", "crop")):
                value = self._base()
                target = value
                for part in where:
                    target = target[part]
                target[key] = {"x": 1}
                self.assertEqual(validate_btp_bundle(value)["errorCode"], "INVALID_FIELD_VALUE", (key, where))


if __name__ == "__main__":
    unittest.main()
