// Entry for the Executive dashboard page (loaded by page/executive_dashboard via frappe.require).
import { mount } from "./executive/shell.js";

frappe.provide("frappe.sfexec");
frappe.sfexec.mount = (wrapper, page) => mount(wrapper, page);
