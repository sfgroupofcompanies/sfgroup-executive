"""Background reads (22 Dec 2026): start_read queues the read and answers at once; the job (run_read) makes the same
read as the direct method, as the person who asked; get_reads hands each answer over once, only to that person."""
from unittest.mock import patch

import frappe
from frappe.tests.utils import FrappeTestCase

from sfgroup_executive import api
from sfgroup_executive.tests.utils import ensure_test_users

GOOD = {"sections": {"pnl": [{"code": "revenue", "value": 1}]}, "errors": []}
KPI_ARGS = {"subsidiary": "SEL", "from_date": "2026-11-01", "to_date": "2026-11-30", "part": "pnl", "monthly": 1}


class TestBackgroundReads(FrappeTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		ensure_test_users()

	def setUp(self):
		s = frappe.get_single("SF Executive Settings")
		s.gateway_url = "https://gw.example.test"
		s.service_key = "k" * 48
		s.timeout_s = 110
		s.save(ignore_permissions=True)
		frappe.set_user("exec@test.local")
		self.queued = []
		p = patch("sfgroup_executive.api.frappe.enqueue", side_effect=lambda *a, **k: self.queued.append((a, k)))
		self.enqueue = p.start()
		self.addCleanup(p.stop)

	def tearDown(self):
		frappe.set_user("Administrator")

	def _run_queued(self):
		"""What a background worker does: run each queued job as the person who queued it."""
		for args, kw in self.queued:
			self.assertEqual(args[0], "sfgroup_executive.api.run_read")
			api.run_read(kw["read_id"], kw["read_path"], kw["read_params"])
		self.queued = []

	@patch("sfgroup_executive.gateway_client.fetch", return_value=GOOD)
	def test_start_answers_at_once_and_the_job_makes_the_read(self, fetch):
		started = api.start_read("get_kpis", frappe.as_json(KPI_ARGS))
		self.assertEqual(set(started), {"id"})
		fetch.assert_not_called()  # nothing read while the person waits on the web worker
		_args, kw = self.queued[0]
		self.assertEqual(kw["queue"], "long")
		self.assertEqual(kw["timeout"], 110 + api.JOB_EXTRA_S)
		self.assertTrue(kw["at_front"])
		self.assertEqual(api.get_reads(frappe.as_json([started["id"]]))["reads"][started["id"]], {"pending": True, "started": False})

		with patch("sfgroup_executive.api.frappe.publish_realtime") as told:
			self._run_queued()
		told.assert_called_once_with(api.READ_EVENT, {"id": started["id"]}, user="exec@test.local")
		# the same gateway read the direct method makes: same path and arguments, the person's email
		base, _key, email, path, params, timeout = fetch.call_args.args
		self.assertEqual((email, path, params["part"], params["monthly"], timeout), ("exec@test.local", "kpis", "pnl", "true", 110))

		first = api.get_reads(frappe.as_json([started["id"]]))["reads"][started["id"]]
		self.assertEqual(first, {"answer": GOOD})
		# handed over once, then forgotten
		self.assertIsNone(api.get_reads(frappe.as_json([started["id"]]))["reads"][started["id"]])

	@patch("sfgroup_executive.gateway_client.fetch", return_value=GOOD)
	def test_the_job_keeps_the_saved_copy_like_a_direct_read(self, fetch):
		api.start_read("get_kpis", frappe.as_json(KPI_ARGS))
		with patch("sfgroup_executive.api.frappe.publish_realtime"):
			self._run_queued()
		saved = api.get_saved(frappe.as_json([{"method": "get_kpis", "args": KPI_ARGS}]))["saved"][0]
		self.assertEqual(saved["sections"], GOOD["sections"])

	@patch("sfgroup_executive.gateway_client.fetch", return_value=GOOD)
	def test_someone_else_never_gets_the_answer(self, fetch):
		started = api.start_read("get_kpis", frappe.as_json(KPI_ARGS))
		with patch("sfgroup_executive.api.frappe.publish_realtime"):
			self._run_queued()
		frappe.set_user("Administrator")
		self.assertIsNone(api.get_reads(frappe.as_json([started["id"]]))["reads"][started["id"]])
		frappe.set_user("exec@test.local")
		self.assertEqual(api.get_reads(frappe.as_json([started["id"]]))["reads"][started["id"]], {"answer": GOOD})

	def test_needs_the_role(self):
		frappe.set_user("plain@test.local")
		self.assertRaises(frappe.PermissionError, api.start_read, "get_kpis", frappe.as_json(KPI_ARGS))
		self.assertRaises(frappe.PermissionError, api.get_reads, frappe.as_json(["x"]))

	def test_only_known_reads_with_their_arguments(self):
		self.assertRaises(frappe.ValidationError, api.start_read, "get_saved", "{}")
		self.assertRaises(frappe.ValidationError, api.start_read, "run_read", "{}")
		self.assertRaises(frappe.ValidationError, api.start_read, "get_kpis", frappe.as_json({"subsidiary": "SEL"}))
		self.assertRaises(frappe.ValidationError, api.start_read, "get_port_containers",
			frappe.as_json({"subsidiary": "SEL", "category": "everything", "from_date": "a", "to_date": "b"}))
		self.assertRaises(frappe.ValidationError, api.get_reads, frappe.as_json(["x"] * (api.READ_MAX_IDS + 1)))
		self.assertEqual(self.queued, [])

	@patch("sfgroup_executive.gateway_client.fetch", return_value={"containers": []})
	def test_container_lists_run_in_the_background_but_are_never_saved(self, fetch):
		args = {"subsidiary": "SEL", "category": "at_port", "from_date": "2026-11-01", "to_date": "2026-11-30"}
		started = api.start_read("get_port_containers", frappe.as_json(args))
		with patch("sfgroup_executive.api.frappe.publish_realtime"):
			self._run_queued()
		self.assertEqual(fetch.call_args.args[3], "kpis/port/containers")
		self.assertEqual(api.get_reads(frappe.as_json([started["id"]]))["reads"][started["id"]], {"answer": {"containers": []}})

	@patch("sfgroup_executive.gateway_client.fetch", side_effect=RuntimeError("boom"))
	def test_a_crashing_read_still_answers_so_the_page_stops_waiting(self, fetch):
		started = api.start_read("get_kpis", frappe.as_json(KPI_ARGS))
		with patch("sfgroup_executive.api.frappe.publish_realtime"), patch("sfgroup_executive.api.frappe.log_error") as logged:
			self._run_queued()
		answer = api.get_reads(frappe.as_json([started["id"]]))["reads"][started["id"]]["answer"]
		self.assertEqual(answer["errors"][0]["code"], "upstream_error")
		self.assertEqual(logged.call_args.kwargs["title"], "Executive dashboard: background read failed")

	@patch("sfgroup_executive.gateway_client.fetch", return_value=GOOD)
	def test_no_background_queue_means_the_read_is_made_on_the_spot(self, fetch):
		self.enqueue.side_effect = ConnectionError("redis queue down")
		self.assertEqual(api.start_read("get_kpis", frappe.as_json(KPI_ARGS)), {"answer": GOOD})

	def test_unknown_or_malformed_ids_are_null(self):
		self.assertEqual(api.get_reads(frappe.as_json(["nope", "../x", 7]))["reads"], {"nope": None, "../x": None, "7": None})


	@patch("sfgroup_executive.gateway_client.fetch", return_value=GOOD)
	def test_a_read_no_worker_has_started_is_taken_back_and_the_job_then_does_nothing(self, fetch):
		started = api.start_read("get_kpis", frappe.as_json(KPI_ARGS))
		self.assertEqual(api.take_over(started["id"]), {"answer": GOOD})
		self.assertEqual(fetch.call_count, 1)
		with patch("sfgroup_executive.api.frappe.publish_realtime") as told:
			self._run_queued()  # the worker gets to it later
		self.assertEqual(fetch.call_count, 1)  # not read twice
		told.assert_not_called()

	@patch("sfgroup_executive.gateway_client.fetch", return_value=GOOD)
	def test_a_read_a_worker_has_started_is_not_taken_back(self, fetch):
		started = api.start_read("get_kpis", frappe.as_json(KPI_ARGS))
		key = api._read_key(started["id"])
		frappe.cache.set_value(key, {**frappe.cache.get_value(key), "state": "running"})
		self.assertEqual(api.get_reads(frappe.as_json([started["id"]]))["reads"][started["id"]], {"pending": True, "started": True})
		self.assertEqual(api.take_over(started["id"]), {"pending": True})
		fetch.assert_not_called()

	def test_take_over_only_for_the_owner(self):
		started = api.start_read("get_kpis", frappe.as_json(KPI_ARGS))
		frappe.set_user("Administrator")
		self.assertEqual(api.take_over(started["id"]), {"answer": None})
		frappe.set_user("plain@test.local")
		self.assertRaises(frappe.PermissionError, api.take_over, started["id"])
