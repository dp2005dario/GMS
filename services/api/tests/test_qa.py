import base64

from tests.conftest import FAKE_STORAGE, as_user
from tests.test_liveops import PARAMETERS, add_member

LEAD = as_user("lead@qa.dev")
TESTER = as_user("tester@qa.dev")
ARTIST = as_user("artist@qa.dev")

JPEG = base64.b64encode(b"\xff\xd8\xff\xe0" + b"0" * 100).decode()
REPLAY = {"v": 1, "game": "racing", "seed": 1, "startFrame": 600, "endFrame": 1800, "finalHash": "a1b2c3d4e5f60718"}


def setup(client, name):
    studio = client.post("/v1/studios", json={"name": name}, headers=LEAD).json()
    game = client.post(
        f"/v1/studios/{studio['id']}/games", json={"name": "Carreras", "platforms": ["web"]}, headers=LEAD
    ).json()
    base = f"/v1/studios/{studio['id']}/games/{game['id']}"
    client.put(f"{base}/parameters", json=PARAMETERS, headers=LEAD)
    key = client.post(f"{base}/environments/qa/keys", json={"label": "QA"}, headers=LEAD).json()["key"]
    return studio, base, {"X-GMS-Key": key}


def report(http, key, **extra):
    body = {"title": "El turbo no se recarga", "severity": "high", "replay": REPLAY, "screenshot": JPEG, **extra}
    return http.post("/v1/runtime/reports", json=body, headers=key)


def test_game_reports_a_bug_with_replay_and_screenshot(client):
    studio, base, key = setup(client, "QA Uno")
    first = report(client, key, reporter="Noelia", config_version=3, client={"fps": 58, "ua": "test"})
    assert first.status_code == 201 and first.json()["number"] == 1
    assert report(client, key).json()["number"] == 2  # numeración correlativa por juego

    listed = client.get(f"{base}/reports", headers=LEAD).json()
    assert [r["number"] for r in listed] == [2, 1]
    one = client.get(f"{base}/reports/1", headers=LEAD).json()
    assert one["environment"] == "qa" and one["frames"] == 1200 and one["severity"] == "high"
    assert one["config_version"] == 3 and one["client"] == {"fps": 58, "ua": "test"}
    assert one["screenshot_url"].startswith("http://storage.test/")

    replay = client.get(f"{base}/reports/1/replay", headers=LEAD)
    assert replay.status_code == 200 and replay.json()["finalHash"] == REPLAY["finalHash"]
    assert any(k.endswith("/screenshot") for k in FAKE_STORAGE.blobs)

    audit = client.get(f"/v1/studios/{studio['id']}/audit", headers=LEAD).json()
    assert any(e["action"] == "bug.reported" for e in (audit["items"] if isinstance(audit, dict) else audit))


def test_reports_need_a_valid_key_and_payload(client):
    _, _, key = setup(client, "QA Dos")
    assert client.post("/v1/runtime/reports", json={"title": "x" * 5, "replay": REPLAY}).status_code == 401
    assert report(client, key, replay={"nope": 1}).status_code == 422
    assert report(client, key, screenshot=base64.b64encode(b"GIF89a").decode()).status_code == 422
    assert report(client, key, title="x").status_code == 422


def test_triage_by_role(client):
    studio, base, key = setup(client, "QA Tres")
    report(client, key)
    add_member(studio["id"], "tester@qa.dev", "qa")
    add_member(studio["id"], "artist@qa.dev", "artist")
    assert client.patch(f"{base}/reports/1", json={"status": "resolved"}, headers=ARTIST).status_code == 403
    resolved = client.patch(f"{base}/reports/1", json={"status": "resolved"}, headers=TESTER)
    assert resolved.status_code == 200 and resolved.json()["closed_at"]
    assert client.get(f"{base}/reports?status=open", headers=LEAD).json() == []
    assert client.get(f"{base}/reports/9", headers=LEAD).status_code == 404


def test_other_studios_cannot_see_reports(client):
    _, base, key = setup(client, "QA Cuatro")
    report(client, key)
    stranger = as_user("intruso@qa.dev")
    client.post("/v1/studios", json={"name": "Intrusos QA"}, headers=stranger)
    assert client.get(f"{base}/reports", headers=stranger).status_code == 404


WEBM = base64.b64encode(b"\x1aE\xdf\xa3" + b"\x00" * 64).decode()


class FakeTranscriber:
    def __init__(self, fail=False):
        self.fail = fail
        self.calls = 0

    def transcribe(self, path):
        from app.workers.transcribe import Transcript

        self.calls += 1
        with open(path, "rb") as f:
            assert f.read(4) == b"\x1aE\xdf\xa3"  # recibe el audio tal cual se subió
        if self.fail:
            raise RuntimeError("audio corrupto")
        return Transcript(text="El jefe me golpea a través del pilar", language="es")


def run_worker(transcriber):
    import asyncio

    from app.workers.transcribe import process_one

    async def drain():
        n = 0
        while await process_one(transcriber, FAKE_STORAGE):
            n += 1
        return n

    return asyncio.run(drain())


def test_voice_note_is_stored_and_transcribed_by_the_worker(client):
    studio, base, key = setup(client, "QA Voz")
    created = report(client, key, voice=WEBM, voice_seconds=4.5)
    assert created.status_code == 201
    pending = client.get(f"{base}/reports/1", headers=LEAD).json()
    assert pending["transcript_status"] == "pending" and pending["voice_url"] and pending["voice_seconds"] == 4.5

    fake = FakeTranscriber()
    assert run_worker(fake) >= 1 and fake.calls >= 1
    done = client.get(f"{base}/reports/1", headers=LEAD).json()
    assert done["transcript_status"] == "done" and done["transcript_lang"] == "es"
    assert "pilar" in done["transcript"]
    audit = client.get(f"/v1/studios/{studio['id']}/audit", headers=LEAD).json()
    items = audit["items"] if isinstance(audit, dict) else audit
    assert any(e["action"] == "bug.transcribed" for e in items)


def test_a_broken_voice_note_does_not_stop_the_worker(client):
    _, base, key = setup(client, "QA Voz Rota")
    report(client, key, voice=WEBM)
    run_worker(FakeTranscriber(fail=True))
    assert client.get(f"{base}/reports/1", headers=LEAD).json()["transcript_status"] == "failed"


def test_voice_must_be_real_audio(client):
    _, _, key = setup(client, "QA Voz Falsa")
    assert report(client, key, voice=base64.b64encode(b"<script>").decode()).status_code == 422
    assert report(client, key).json()["number"] == 1  # sin voz sigue funcionando
