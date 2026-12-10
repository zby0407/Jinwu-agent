import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_package_data_includes_nested_bundle_agents_and_skills() -> None:
    pyproject = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    patterns = set(pyproject["tool"]["setuptools"]["package-data"]["jw"])

    assert "subagents/**/*.yaml" in patterns
    assert "subagents/**/skills/**/*" in patterns


def test_package_data_includes_the_skill_registry() -> None:
    """The WebUI skill page reads ``jw/subagents/skill_registry.json`` to place
    each bundled Skill under its owning Agent; without it the page lists Skills
    with no assignment (and Python's registry loses its role scoping)."""
    pyproject = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    patterns = set(pyproject["tool"]["setuptools"]["package-data"]["jw"])

    assert "subagents/skill_registry.json" in patterns
    assert (ROOT / "jw" / "subagents" / "skill_registry.json").is_file()


def test_installed_planner_schemas_resolve_without_a_checkout(
    tmp_path, monkeypatch
) -> None:
    import research_layout

    pyproject = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    setuptools = pyproject["tool"]["setuptools"]
    assert "research.planner.specs" in setuptools["packages"]["find"]["include"]
    assert "*.schema.json" in setuptools["package-data"]["research.planner.specs"]

    site_packages = tmp_path / "site-packages"
    module_path = site_packages / "research_layout" / "__init__.py"
    schema_dir = site_packages / "research" / "planner" / "specs"
    schema_dir.mkdir(parents=True)
    monkeypatch.setattr(research_layout, "__file__", str(module_path))
    monkeypatch.delenv("JW_PROJECT_ROOT", raising=False)
    assert research_layout.project_root() == site_packages

    override = tmp_path / "project"
    monkeypatch.setenv("JW_PROJECT_ROOT", str(override))
    assert research_layout.project_root() == override


def test_bundle_manifests_have_their_declared_skills() -> None:
    import yaml

    for bundle_name in ("core", "solar"):
        bundle_dir = ROOT / "jw" / "subagents" / bundle_name
        manifest = yaml.safe_load(
            (bundle_dir / "bundle.yaml").read_text(encoding="utf-8")
        )
        for skill_name in manifest["skills"]:
            assert (bundle_dir / "skills" / skill_name / "SKILL.md").is_file()
