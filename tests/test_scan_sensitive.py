"""scripts/scan_sensitive.py: finds the patterns, never prints the matched text, passes without the secret."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
import scan_sensitive as s  # noqa: E402


def test_finds_a_match_by_file_and_line_without_printing_it(tmp_path):
    f = tmp_path / "a.txt"
    f.write_text("fine\nthe secret-word is here\n")
    found = s.scan([str(f)], s.patterns("# comment\nsecret-word\n\nother"))
    assert found == [f"{f}:2 matches pattern 1"]
    assert "secret-word" not in found[0]


def test_case_is_ignored_and_file_names_count(tmp_path):
    f = tmp_path / "SECRET-WORD.md"
    f.write_text("Secret-Word")
    assert len(s.scan([str(f)], s.patterns("secret-word"))) == 2


def test_without_the_secret_it_warns_and_passes(monkeypatch, capsys):
    monkeypatch.delenv("SENSITIVE_PATTERNS", raising=False)
    assert s.main([]) == 0
    assert "not scanned" in capsys.readouterr().out


def test_clean_files_pass(tmp_path):
    f = tmp_path / "b.txt"
    f.write_text("nothing to see")
    assert s.scan([str(f), str(tmp_path / "missing.txt")], s.patterns("secret-word")) == []
