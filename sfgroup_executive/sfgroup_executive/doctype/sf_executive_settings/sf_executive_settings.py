from urllib.parse import urlparse

import frappe
from frappe.model.document import Document

# The service key is sent in a header, so plain http is only allowed to a gateway on this same machine (local tests).
LOCAL_HOSTS = ("localhost", "127.0.0.1")


class SFExecutiveSettings(Document):
	def validate(self):
		if self.gateway_url:
			self.gateway_url = self.gateway_url.strip().rstrip("/")
			u = urlparse(self.gateway_url)
			if not (u.scheme == "https" or (u.scheme == "http" and u.hostname in LOCAL_HOSTS)) or not u.hostname:
				frappe.throw("Gateway URL must start with https://")
		if self.timeout_s is not None and not (10 <= int(self.timeout_s) <= 290):
			frappe.throw("Timeout must be between 10 and 290 seconds")
