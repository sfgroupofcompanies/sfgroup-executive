import frappe


def ensure_test_users():
	"""exec@test.local has the Executive Dashboard role; plain@test.local has only desk access. Test site only."""
	for email, roles in (("exec@test.local", ["Executive Dashboard"]), ("plain@test.local", [])):
		if not frappe.db.exists("User", email):
			u = frappe.get_doc({"doctype": "User", "email": email, "first_name": email.split("@")[0],
				"send_welcome_email": 0, "user_type": "System User"})
			u.insert(ignore_permissions=True)
		u = frappe.get_doc("User", email)
		u.roles = [r for r in u.roles if r.role == "Executive Dashboard" and roles]
		for r in roles:
			if r not in [x.role for x in u.roles]:
				u.append("roles", {"role": r})
		u.save(ignore_permissions=True)
	frappe.db.commit()
