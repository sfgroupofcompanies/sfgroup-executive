// Executive dashboard (design 2026-12-05). The page itself lives in public/js/executive.bundle.js.
frappe.pages["executive-dashboard"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({ parent: wrapper, title: __("Executive dashboard"), single_column: true });
	frappe.require(["executive.bundle.js", "executive.bundle.css"], () => {
		if (frappe.sfexec && frappe.sfexec.mount) frappe.sfexec.mount(wrapper, page);
	});
};
