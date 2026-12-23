import Pattern from "./pdf-viewer";
import utils from "@patternslib/patternslib/src/core/utils";
import printJS from "print-js-updated";

// jsdom has no canvas and cannot run pdf.js. Mock react-pdf.
jest.mock("./assets", () => ({
    WORKER_SRC: "worker.mjs",
    SPINNER_URL: "spinner.svg",
    PDFJS_OPTIONS: {},
}));
jest.mock("react-pdf", () => {
    const { createElement, useEffect } = require("react");
    const pdf = {
        numPages: 3,
        getPage: async () => ({
            rotate: 0,
            getViewport: () => ({ width: 600, height: 800 }),
        }),
    };
    return {
        pdfjs: { GlobalWorkerOptions: {} },
        Document: ({ children, className, onLoadSuccess }) => {
            useEffect(() => {
                onLoadSuccess(pdf);
            }, []);
            return createElement("div", { className }, children);
        },
        Page: ({ pageNumber }) => createElement("canvas", { "data-page": pageNumber }),
    };
});
jest.mock("print-js-updated", () => jest.fn());
jest.mock("./supported", () => ({ isSupported: () => true }));

// The ResizeObserver stub of @patternslib/dev has no disconnect method.
global.ResizeObserver = class {
    observe() {}
    disconnect() {}
};

const PDF_URL = "https://example.org/doc/@@download/file/report.pdf";

// Let the pattern init, the lazy imports and the React renders complete.
const settle = async () => {
    for (let i = 0; i < 10; i++) {
        await utils.timeout(10);
    }
};

const mount = async (html) => {
    document.body.innerHTML = html;
    const el = document.querySelector(".pat-pdf-viewer");
    const instance = new Pattern(el);
    await settle();
    return { el, instance };
};

const button = (el, label) => el.querySelector(`[aria-label="${label}"]`);
const count = (el) =>
    el.querySelector(".pdf-viewer-page-count [aria-hidden]").textContent;

describe("pat-pdf-viewer", () => {
    beforeEach(() => {
        document.body.innerHTML = "";
        jest.clearAllMocks();
    });

    afterEach(() => {
        const el = document.querySelector(".pat-pdf-viewer");
        el?.["pattern-pdf-viewer"]?.destroy();
    });

    it("mounts from a child link", async () => {
        const { el } = await mount(`
            <div class="pat-pdf-viewer">
                <a href="${PDF_URL}">Download the document</a>
            </div>
        `);

        expect(el.querySelector(".pdf-viewer [role=toolbar]")).toBeTruthy();
        expect(count(el)).toBe("1 / 3");
        const download = button(el, "Download");
        expect(download.getAttribute("href")).toBe(PDF_URL);
        expect(download.getAttribute("target")).toBe("_blank");
        expect(el.querySelectorAll(".pdf-viewer-page")).toHaveLength(3);
    });

    it("mounts from the url option", async () => {
        const { el } = await mount(`
            <div class="pat-pdf-viewer" data-pat-pdf-viewer='{"url": "${PDF_URL}"}'></div>
        `);

        expect(count(el)).toBe("1 / 3");
        expect(button(el, "Download").getAttribute("href")).toBe(PDF_URL);
    });

    it("warns and renders nothing without a url", async () => {
        const warn = jest.spyOn(console, "warn").mockImplementation(() => {});

        const { el } = await mount(`<div class="pat-pdf-viewer"></div>`);

        expect(el.innerHTML).toBe("");
        expect(warn).toHaveBeenCalled();
        expect(String(warn.mock.calls[0])).toContain("No PDF url");
        warn.mockRestore();
    });

    it("changes the page inside the bounds", async () => {
        const { el } = await mount(`
            <div class="pat-pdf-viewer" data-pat-pdf-viewer='{"display": "single"}'>
                <a href="${PDF_URL}">PDF</a>
            </div>
        `);

        expect(el.querySelectorAll(".pdf-viewer-page")).toHaveLength(1);
        expect(button(el, "Previous page").disabled).toBe(true);
        expect(button(el, "Next page").disabled).toBe(false);

        button(el, "Next page").click();
        await settle();
        expect(count(el)).toBe("2 / 3");

        button(el, "Next page").click();
        await settle();
        expect(count(el)).toBe("3 / 3");
        expect(button(el, "Next page").disabled).toBe(true);

        button(el, "Previous page").click();
        await settle();
        expect(count(el)).toBe("2 / 3");
        expect(button(el, "Previous page").disabled).toBe(false);
    });

    it("prints the document", async () => {
        const { el } = await mount(`
            <div class="pat-pdf-viewer"><a href="${PDF_URL}">PDF</a></div>
        `);

        button(el, "Print").click();
        await settle();

        expect(printJS).toHaveBeenCalledWith({ printable: PDF_URL, type: "pdf" });
    });

    it("unmounts on destroy", async () => {
        const { el, instance } = await mount(`
            <div class="pat-pdf-viewer"><a href="${PDF_URL}">PDF</a></div>
        `);
        expect(el.querySelector(".pdf-viewer")).toBeTruthy();

        instance.destroy();

        expect(el.innerHTML).toBe("");
        expect(el["pattern-pdf-viewer"]).toBeUndefined();
    });

    describe("text version", () => {
        const tabKey = "imio.pdfviewer.tab";
        const panelFor = (tab) =>
            document.getElementById(tab.getAttribute("aria-controls"));
        const mountWithText = () =>
            mount(`
                <div class="pat-pdf-viewer" data-pat-pdf-viewer='{"display": "single"}'>
                    <p data-pdf-viewer-text><a href="/minutes">Meeting minutes</a></p>
                    <a href="${PDF_URL}">PDF</a>
                </div>
            `);

        afterEach(() => {
            window.localStorage.removeItem(tabKey);
        });

        it.each([
            { source: "missing", html: "" },
            { source: "blank", html: "<p data-pdf-viewer-text>   </p>" },
        ])("shows the PDF without tabs when the text is $source", async ({ html }) => {
            window.localStorage.setItem(tabKey, "text");
            const { el } = await mount(`
                <div class="pat-pdf-viewer">
                    <a href="${PDF_URL}">PDF</a>
                    ${html}
                </div>
            `);

            expect(
                el.querySelector("[role=tablist], [role=tab], [role=tabpanel]"),
            ).toBeNull();
            expect(count(el)).toBe("1 / 3");
        });

        it("links each tab to its panel and keeps the PDF link separate", async () => {
            const { el } = await mountWithText();
            const list = el.querySelector("[role=tablist]");
            expect(list.getAttribute("aria-label")).toBe("Document views");
            const tabs = list.querySelectorAll("[role=tab]");
            expect(Array.from(tabs, (tab) => tab.textContent)).toEqual([
                "Document",
                "Text version",
            ]);

            for (const tab of tabs) {
                const panel = panelFor(tab);
                expect(panel.getAttribute("role")).toBe("tabpanel");
                expect(panel.getAttribute("aria-labelledby")).toBe(tab.id);
            }
            expect(panelFor(tabs[0]).querySelector(".pdf-viewer-page")).toBeTruthy();
            expect(panelFor(tabs[1]).textContent).toContain("Meeting minutes");
            expect(button(el, "Download").getAttribute("href")).toBe(PDF_URL);
        });

        it("moves focus and selection together without turning the PDF page", async () => {
            const { el } = await mountWithText();
            const [pdf, text] = el.querySelectorAll("[role=tab]");
            const checkSelection = (selected) => {
                expect(document.activeElement).toBe(selected);
                for (const tab of [pdf, text]) {
                    const active = tab === selected;
                    expect(tab.getAttribute("aria-selected")).toBe(String(active));
                    expect(tab.tabIndex).toBe(active ? 0 : -1);
                    expect(panelFor(tab).hidden).toBe(!active);
                }
            };
            const press = async (key, target) => {
                const event = new KeyboardEvent("keydown", {
                    key,
                    bubbles: true,
                    cancelable: true,
                });
                document.activeElement.dispatchEvent(event);
                await settle();
                expect(event.defaultPrevented).toBe(true);
                checkSelection(target);
            };

            pdf.focus();
            checkSelection(pdf);
            await press("ArrowRight", text);
            expect(button(el, "Next page")).toBeNull();
            await press("ArrowRight", pdf);
            expect(count(el)).toBe("1 / 3");
            await press("ArrowLeft", text);
            await press("ArrowLeft", pdf);
            await press("End", text);
            await press("Home", pdf);
        });

        it("keeps the PDF usable on error and focuses the text after a retry", async () => {
            const originalFetch = global.fetch;
            global.fetch = jest
                .fn()
                .mockResolvedValueOnce({ ok: false, status: 503 })
                .mockResolvedValueOnce({
                    ok: true,
                    text: async () => "<p>Full text</p>",
                });
            try {
                const { el } = await mount(`
                    <div class="pat-pdf-viewer" data-pat-pdf-viewer='{"text-url": "/full-text"}'>
                        <a href="${PDF_URL}">PDF</a>
                    </div>
                `);
                const [pdf, text] = el.querySelectorAll("[role=tab]");
                expect(global.fetch).not.toHaveBeenCalled();
                text.click();
                await settle();
                const panel = panelFor(text);
                expect(panel.querySelector("[role=alert]").textContent).toBe(
                    "The text version cannot be loaded.",
                );

                pdf.click();
                await settle();
                expect(count(el)).toBe("1 / 3");
                text.click();
                await settle();
                const retry = panel.querySelector("button");
                expect(retry.textContent).toBe("Try again");
                expect(global.fetch).toHaveBeenCalledTimes(1);
                retry.focus();
                retry.click();
                await settle();

                expect(global.fetch.mock.calls.map(([url]) => url)).toEqual([
                    "/full-text",
                    "/full-text",
                ]);
                expect(panel.querySelector("[role=alert]")).toBeNull();
                expect(panel.textContent).toContain("Full text");
                expect(document.activeElement).toBe(panel);
            } finally {
                if (originalFetch === undefined) {
                    delete global.fetch;
                } else {
                    global.fetch = originalFetch;
                }
            }
        });
    });
});
