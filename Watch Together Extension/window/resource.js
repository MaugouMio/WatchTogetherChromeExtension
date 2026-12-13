var soundVolume;
var joinSound = new Audio(chrome.runtime.getURL("sounds/user_join.mp3"));
var leaveSound = new Audio(chrome.runtime.getURL("sounds/user_leave.mp3"));

function setSoundVolume(volume) {
	soundVolume = volume;
	joinSound.volume = soundVolume;
	leaveSound.volume = soundVolume;
	chrome.storage.sync.set({ watchTogetherSoundVolume: volume });
}



function setAddSongsOpacity(opacity) {
	let clamped = Math.max(0.2, Math.min(1, Number(opacity) || 1));
	chrome.storage.sync.set({ watchTogetherAddSongsOpacity: clamped });
}



// get the setting data in storage
async function fetchData() {
	chrome.storage.sync.get(null, (storage) => {
		if (storage.watchTogetherSoundVolume === undefined)
			setSoundVolume(0.4);
		else
			setSoundVolume(storage.watchTogetherSoundVolume);
		
		window.postMessage({"type": "init_volume", "value": soundVolume * 100});

		let opacity = storage.watchTogetherAddSongsOpacity === undefined ? 1 : storage.watchTogetherAddSongsOpacity;
		window.postMessage({"type": "init_opacity", "value": opacity * 100});
	});
}
window.addEventListener("load", () => {
	fetchData();
});

window.addEventListener("message", (event) => {
	if (event.source !== window || !event.data)
		return;
	let msg = event.data;
	switch (msg.type) {
		case "join_sound":
			joinSound.play();
			break;
		case "leave_sound":
			leaveSound.play();
			break;
		case "sound_volume":
			setSoundVolume(msg.value / 100);
			break;
		case "add_songs_opacity":
			setAddSongsOpacity(msg.value / 100);
			break;
		case "export_bookmarks":
			chrome.runtime.sendMessage({
				type: "export_bookmarks",
				html: msg.html,
				filename: msg.filename
			}, (response) => {
				if (chrome.runtime.lastError || (response && !response.ok)) {
					window.postMessage({
						type: "export_bookmarks_fallback",
						html: msg.html,
						filename: msg.filename
					});
				}
			});
			break;
	}
});