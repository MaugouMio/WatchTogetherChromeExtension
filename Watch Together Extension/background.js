chrome.action.onClicked.addListener(function(tab) {
	chrome.tabs.create({ url: chrome.runtime.getURL("window/index.html") });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
	if (message && message.type === "export_bookmarks") {
		const dataUrl = "data:text/html;charset=utf-8," + encodeURIComponent(message.html);
		chrome.downloads.download({
			url: dataUrl,
			filename: message.filename,
			saveAs: true
		}, (downloadId) => {
			if (chrome.runtime.lastError) {
				sendResponse({ ok: false, error: chrome.runtime.lastError.message });
			}
			else {
				sendResponse({ ok: true, downloadId: downloadId });
			}
		});
		return true;
	}
});