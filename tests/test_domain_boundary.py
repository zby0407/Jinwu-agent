"""Guard the canonical deterministic domain package boundary."""

import importlib
import tomllib
from pathlib import Path

from jw.domain import DOMAIN_PACKAGES, ensure_domain_source_path


def test_domain_packages_are_importable():
    ensure_domain_source_path()

    for package in DOMAIN_PACKAGES:
        assert importlib.import_module(package) is not None


def test_packaging_includes_all_domain_packages():
    config = tomllib.loads(Path("pyproject.toml").read_text(encoding="utf-8"))
    include = config["tool"]["setuptools"]["packages"]["find"]["include"]

    for package in DOMAIN_PACKAGES:
        assert package in include


def test_automatic_experiment_sandbox_runner_is_package_data():
    config = tomllib.loads(Path("pyproject.toml").read_text(encoding="utf-8"))
    package_data = config["tool"]["setuptools"]["package-data"]

    assert "sandbox_runner.sh" in package_data["automatic_experiment"]


def test_automatic_experiment_resource_falls_back_to_package_files(tmp_path):
    from automatic_experiment.resources import automatic_experiment_resource

    path = automatic_experiment_resource("sandbox_runner.sh", tmp_path)

    assert path.parent.name == "automatic_experiment"
    assert path.name == "sandbox_runner.sh"
    assert path.is_file()


def test_automatic_experiment_resource_prefers_source_checkout(tmp_path):
    from automatic_experiment.resources import automatic_experiment_resource

    checkout = tmp_path / "src" / "automatic_experiment" / "sandbox_runner.sh"
    checkout.parent.mkdir(parents=True)
    checkout.write_text("#!/bin/sh\n", encoding="utf-8")

    assert automatic_experiment_resource("sandbox_runner.sh", tmp_path) == checkout
