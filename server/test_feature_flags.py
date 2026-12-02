import os
import unittest
from unittest import mock

from server.feature_flags import (
    DEFAULT_PIPELINE,
    PIPELINE_ENV_KEY,
    get_pipeline,
    is_v31_pipeline,
    parse_pipeline,
)


class FeatureFlagsTest(unittest.TestCase):
    def test_default_is_v1(self) -> None:
        self.assertEqual(DEFAULT_PIPELINE, "v1")
        self.assertEqual(get_pipeline({}), "v1")
        self.assertFalse(is_v31_pipeline({}))

    def test_parse_values(self) -> None:
        self.assertEqual(parse_pipeline("v1"), "v1")
        self.assertEqual(parse_pipeline(" V31 "), "v31")
        self.assertIsNone(parse_pipeline("v2"))
        self.assertIsNone(parse_pipeline(""))
        self.assertIsNone(parse_pipeline(None))
        self.assertIsNone(parse_pipeline(31))

    def test_reads_env_mapping(self) -> None:
        self.assertEqual(get_pipeline({PIPELINE_ENV_KEY: "v31"}), "v31")
        self.assertTrue(is_v31_pipeline({PIPELINE_ENV_KEY: "v31"}))
        self.assertEqual(get_pipeline({PIPELINE_ENV_KEY: "v1"}), "v1")

    def test_invalid_value_falls_back_to_v1(self) -> None:
        self.assertEqual(get_pipeline({PIPELINE_ENV_KEY: "v3"}), "v1")
        self.assertEqual(get_pipeline({PIPELINE_ENV_KEY: "  "}), "v1")

    def test_reads_process_environment(self) -> None:
        with mock.patch.dict(os.environ, {PIPELINE_ENV_KEY: "v31"}):
            self.assertEqual(get_pipeline(), "v31")
        env_without_flag = {k: v for k, v in os.environ.items() if k != PIPELINE_ENV_KEY}
        with mock.patch.dict(os.environ, env_without_flag, clear=True):
            self.assertEqual(get_pipeline(), "v1")


if __name__ == "__main__":
    unittest.main()
