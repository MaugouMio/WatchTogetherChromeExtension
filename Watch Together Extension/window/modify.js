const sanitizePolicy = trustedTypes.createPolicy('sanitizePolicy', { createHTML: (string) => string });

const YTPlayerState = {
	UNLOADED: -1,
	ENDED: 0,
	PLAYING: 1,
	PAUSED: 2,
	BUFFERING: 3,
	CUED: 5
}

const PlayMode = {
	DEFAULT: 0,
	LOOP: 1,
	RANDOM: 2
}

var selfClosing = false;

var initCheck;
var ytPlayer;
var htmlVideo;
var ytPlayerReady = false;

var isFirstLoad = false;
var bufferStartTime = 0;

var searchResultPlaylist = [];
var playlistPreviewItems = [];

var ws = undefined;
var serverPlaylist = [];  // playlist data from server
var playlistObjs = [];  // client playlist objects
var playingID = -1;
var serverCallPlayTime = -1;
var serverPlayTime = -1;
var serverPaused = false;
var serverPlayMode = PlayMode.DEFAULT;
var serverPlaybackRate = 1;
var serverSelfLoop = false;
var serverHasPin = false;
var cacheVideoInfo = {};
var cachePlaylistInfo = {};
var targetPageTitle = "WatchTogether";
var titleObserver = null;
var isApplyingTitle = false;

var currentPlaylistId = "";
var currentPlaylistName = "";
var serverPlaylists = [];
var selectedPreviewPlaylistId = "";
var previewPlaylistData = null;

var userList = [];
var selfUserID;
var userListFolded = false;

var rightClickVideoIdx = -1;

var draggingIdx = -1;
var draggingObj = null;
var dragLastEnter = null;

function videoDragMouseDown(e) {
	draggingObj = this;
	draggingIdx = parseInt(this.parentElement.getAttribute("video-idx"));
	document.body.style.cursor = "grabbing";
	document.body.classList.add("inheritCursors");
	this.parentElement.style.border = "thick dashed";
}

function onMouseUp(e) {
	if (draggingObj != null) {
		document.body.style.cursor = null;
		document.body.classList.remove("inheritCursors");
		draggingObj.parentElement.style.border = null;
		if (dragLastEnter != null) {
			let idx = parseInt(dragLastEnter.getAttribute("video-idx"));
			sendMsg({"type": "move", "from": draggingIdx, "to": idx});
			dragLastEnter = null;
		}
		draggingIdx = -1;
		draggingObj = null;
	}
}
document.addEventListener("mouseup", onMouseUp);

function videoDragEnter(e) {
	if (draggingIdx < 0)
		return false;
	
	let idx = parseInt(this.getAttribute("video-idx"));
	if (idx == draggingIdx)
		return false;
	
	dragLastEnter = this;
	
	const borderColor = "8px ridge #00ff00";
	if (draggingIdx < idx)
		this.style["border-bottom"] = borderColor;
	else
		this.style["border-top"] = borderColor;
}

function videoDragLeave(e) {
	if (draggingIdx < 0)
		return false;
	
	let idx = parseInt(this.getAttribute("video-idx"));
	if (idx == draggingIdx)
		return false;
	
	dragLastEnter = null;
	this.style = null;
}

function onClickOutside(e) {
	rightClickMenu.style.visibility = "hidden";
	document.removeEventListener("click", onClickOutside);
}

function videoRightClick(e) {
	e.preventDefault();
	e.stopPropagation();
	document.addEventListener("click", onClickOutside);
	
	const rect = e.target.getBoundingClientRect();
	rightClickMenu.style.visibility = "visible";
	rightClickMenu.style.top = `${rect.top + e.offsetY + 3}px`;
	rightClickMenu.style.left  = `${rect.left + e.offsetX + 3}px`;
	
	rightClickVideoIdx = parseInt(e.currentTarget.getAttribute("video-idx"));
	
	let isPinnedVideo = serverHasPin && rightClickVideoIdx == playlistObjs.length - 1;
	if (isPinnedVideo)
		pinBottomButton.innerHTML = sanitizePolicy.createHTML("Remove Pin");
	else
		pinBottomButton.innerHTML = sanitizePolicy.createHTML("Pin to Bottom");
	
	if (isPinnedVideo || rightClickVideoIdx == playingID || rightClickVideoIdx == playingID + 1)
		moveToNextButton.style.display = "None";
	else
		moveToNextButton.style.display = null;
	
	if (isPinnedVideo || rightClickVideoIdx == playingID)
		interruptButton.style.display = "None";
	else
		interruptButton.style.display = null;
}

// ============= WebSocket server protocol ============= //

// send msg to WebSocket server
function sendMsg(msg) {
	if (ws === undefined)
		return;
	
	var data = JSON.stringify(msg);
	ws.send(data);
}
// on WebSocket connected
function onConnected() {
	$ipInfo.innerHTML = sanitizePolicy.createHTML("Connected to " + watchTogetherIP);
	sendMsg({"type": "name", "name": nickName});
};
// on WebSocket connect failed
// function onConnectFailed() {
	// $ipInfo.innerHTML = sanitizePolicy.createHTML("Can not connect to " + watchTogetherIP);
// };
// on WebSocket server closed
function onServerClosed() {
	if (selfClosing)
		return;
	
	alert("Remote server closed!");
	history.back();
};

function normalizeTitleText(str) {
	return String(str || "").replace(/\s+/g, " ").trim();
}

function applyPageTitle() {
	if (isApplyingTitle || document.title === targetPageTitle)
		return;
	isApplyingTitle = true;
	try {
		document.title = targetPageTitle;
		if (titleObserver)
			titleObserver.takeRecords();
	}
	finally {
		isApplyingTitle = false;
	}
}

function updatePageTitle() {
	if (playingID >= 0 && serverPlaylist[playingID]) {
		const videoID = serverPlaylist[playingID].vid;
		const info = cacheVideoInfo[videoID];
		if (info && info.title) {
			const cleanTitle = normalizeTitleText(info.title);
			targetPageTitle = cleanTitle ? `${cleanTitle} - WatchTogether` : "WatchTogether";
			applyPageTitle();
			return;
		}
	}
	targetPageTitle = "WatchTogether";
	applyPageTitle();
}

function startTitleGuard() {
	if (titleObserver || !document.head)
		return;
	titleObserver = new MutationObserver(() => {
		applyPageTitle();
	});
	titleObserver.observe(document.head, {
		childList: true,
		subtree: true,
		characterData: true
	});
	document.addEventListener("yt-navigate-finish", applyPageTitle);
	document.addEventListener("yt-page-data-updated", applyPageTitle);
	applyPageTitle();
}

function refreshPlaylistCount() {
	if (playingID < 0)
		playlistCountInfo.innerHTML = sanitizePolicy.createHTML(`- / ${serverPlaylist.length}`);
	else
		playlistCountInfo.innerHTML = sanitizePolicy.createHTML(`${playingID + 1} / ${serverPlaylist.length}`);
}
function updatePlaylistOverlay(idx) {
	if (idx == playingID) {
		playlistObjs[idx].overlayObj.style.visibility = "visible";
		playlistObjs[idx].overlayObj.style["text-decoration"] = null;
		playlistObjs[idx].overlayObj.innerHTML = sanitizePolicy.createHTML("playing");
	}
	else {
		if (serverPlaylist[idx].invalid == "")
			playlistObjs[idx].overlayObj.style.visibility = "hidden";
		else {
			playlistObjs[idx].overlayObj.style.visibility = "visible";
			playlistObjs[idx].overlayObj.style["text-decoration"] = "line-through";
			playlistObjs[idx].overlayObj.innerHTML = sanitizePolicy.createHTML(serverPlaylist[idx].invalid);
		}
	}
}
function rebuildPlaylist() {
	$playlistContainer.innerHTML = sanitizePolicy.createHTML("");
	draggingIdx = -1;  // reset drag event
	playlistObjs = [];
	for (let i = 0; i < serverPlaylist.length; i++) {
		const videoID = serverPlaylist[i].vid;
		const userName = serverPlaylist[i].user;
		
		var btnFrame = document.createElement("div");
		btnFrame.className = "playlist-item";
		btnFrame.setAttribute("video-idx", i);
		btnFrame.addEventListener("contextmenu", videoRightClick);
		
			let btnDrag = document.createElement("button");
			btnDrag.className = "playlist-drag";
			btnDrag.innerHTML = sanitizePolicy.createHTML("⠿");
			if (!serverHasPin || i < serverPlaylist.length - 1) {
				btnFrame.addEventListener("mouseover", videoDragEnter);
				btnFrame.addEventListener("mouseout", videoDragLeave);
				
				btnDrag.addEventListener("mousedown", videoDragMouseDown);
			}
			else {
				btnDrag.style.color = "red";
				btnDrag.style.cursor = "not-allowed";
				btnFrame.style["border-top"] = "4px solid yellow";
			}
			btnFrame.appendChild(btnDrag);
		
			let btn = document.createElement("button");
			btn.className = "playlist-item-button";
			btn.addEventListener('click', function() {
				if (i != playingID)
					sendMsg({"type": "load", "id": i});
			});
			btnFrame.appendChild(btn);
			
				let img = document.createElement("img");
				let imageUrl = "https://i.ytimg.com/vi/" + videoID + "/default.jpg";
				img.src = imageUrl
				btn.appendChild(img);
				
				let infoFrame = document.createElement("div");
				infoFrame.className = "playlist-item-info";
				btn.appendChild(infoFrame);
				
					let title = document.createElement("p");
					title.className = "playlist-item-info-text";
					title.style.height = "60%";
					infoFrame.appendChild(title);
					
					let author = document.createElement("p");
					author.className = "playlist-item-info-text";
					author.style.height = "20%";
					author.style["text-wrap"] = "nowrap";
					infoFrame.appendChild(author);
					
					let fromUser = document.createElement("p");
					fromUser.className = "playlist-item-info-text";
					fromUser.style.height = "20%";
					fromUser.style["text-wrap"] = "nowrap";
					fromUser.innerHTML = sanitizePolicy.createHTML(userName);
					infoFrame.appendChild(fromUser);
			
			let playingOverlay = document.createElement("div");
			playingOverlay.className = "playing-overlay";
			btnFrame.appendChild(playingOverlay);
			
			let btnRemove = document.createElement("button");
			btnRemove.className = "playlist-remove";
			btnRemove.innerHTML = sanitizePolicy.createHTML("X");
			btnRemove.addEventListener('click', function(event) {
				sendMsg({"type": "remove", "id": i});
			});
			btnFrame.appendChild(btnRemove);
		
		$playlistContainer.appendChild(btnFrame);
		playlistObjs.push({ obj: btnFrame, overlayObj: playingOverlay });
		updatePlaylistOverlay(i);
		
		// write video title and author
		let cacheData = cacheVideoInfo[videoID];
		if (cacheData === undefined) {
			fetch(`https://noembed.com/embed?dataType=json&url=https://www.youtube.com/watch?v=${videoID}`)
				.then(res => res.json())
				.then(data => {
					title.innerHTML = sanitizePolicy.createHTML(data.title);
					author.innerHTML = sanitizePolicy.createHTML(data.author_name);
					// cache data for less html request
					cacheVideoInfo[videoID] = { title: data.title, author: data.author_name };
					if (i == playingID)
						updatePageTitle();
				});
		}
		else {
			title.innerHTML = sanitizePolicy.createHTML(cacheData.title);
			author.innerHTML = sanitizePolicy.createHTML(cacheData.author);
		}
	}
	
	if (playlistObjs.length == 0)
		$playlistContainer.innerHTML = sanitizePolicy.createHTML("Search and add videos to playlist");
	
	refreshPlaylistCount();
	updatePageTitle();
}

function isPlaylistManagerOpen() {
	return typeof playlistManagerMask !== "undefined" && playlistManagerMask.style.visibility === "visible";
}

function isAddSongsOpen() {
	return typeof addSongsModal !== "undefined" && addSongsModal.style.display === "flex";
}

function openAddSongsModal() {
	if (typeof addSongsModal === "undefined")
		return;
	addSongsModal.style.display = "flex";
	if (typeof addSongsButton !== "undefined")
		addSongsButton.classList.add("active");
	if (typeof $urlInput !== "undefined")
		$urlInput.focus();
}

function closeAddSongsModal() {
	if (typeof addSongsModal === "undefined")
		return;
	addSongsModal.style.display = "none";
	if (typeof addSongsButton !== "undefined")
		addSongsButton.classList.remove("active");
}

function toggleAddSongsModal() {
	if (isAddSongsOpen())
		closeAddSongsModal();
	else
		openAddSongsModal();
}

function updateActivePlaylistBar() {
	if (typeof activePlaylistNameText === "undefined")
		return;
	let matched = serverPlaylists.find(pl => pl.id === currentPlaylistId);
	let displayName = matched ? matched.name : currentPlaylistName;
	activePlaylistNameText.textContent = displayName ? `Playlist: ${displayName}` : "Playlist: -";
	activePlaylistNameText.title = currentPlaylistId ? `ID: ${currentPlaylistId}` : "";
}

function renderPlaylistManagerList() {
	if (typeof pmPlaylistList === "undefined")
		return;
	pmPlaylistList.innerHTML = sanitizePolicy.createHTML("");
	if (serverPlaylists.length === 0) {
		let emptyHint = document.createElement("div");
		emptyHint.className = "pm-empty-hint";
		emptyHint.textContent = "No playlists on server.";
		pmPlaylistList.appendChild(emptyHint);
		return;
	}

	for (let i = 0; i < serverPlaylists.length; i++) {
		const pl = serverPlaylists[i];
		let item = document.createElement("button");
		item.className = "pm-playlist-item";
		if (pl.id === selectedPreviewPlaylistId)
			item.classList.add("selected");
		if (pl.id === currentPlaylistId)
			item.classList.add("active-room");
		item.addEventListener("click", function() {
			if (selectedPreviewPlaylistId !== pl.id) {
				selectedPreviewPlaylistId = pl.id;
				previewPlaylistData = null;
				renderPlaylistManagerList();
				renderPlaylistPreviewLoading(pl);
				sendMsg({"type": "preview_playlist", "id": pl.id});
			}
		});

		let topRow = document.createElement("div");
		topRow.className = "pm-playlist-item-top";
		item.appendChild(topRow);

		let nameSpan = document.createElement("span");
		nameSpan.className = "pm-playlist-item-name";
		nameSpan.textContent = pl.name;
		topRow.appendChild(nameSpan);

		if (pl.id === currentPlaylistId) {
			let activeBadge = document.createElement("span");
			activeBadge.className = "pm-badge";
			activeBadge.textContent = "Playing";
			topRow.appendChild(activeBadge);
		}

		let metaRow = document.createElement("div");
		metaRow.className = "pm-playlist-item-meta";
		metaRow.textContent = `${pl.count} clip(s) · ID: ${pl.id}`;
		item.appendChild(metaRow);

		pmPlaylistList.appendChild(item);
	}
}

function escapeBookmarkHtml(str) {
	return String(str)
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function sanitizeDownloadFilename(name) {
	let cleaned = String(name || "playlist").replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").trim();
	return cleaned || "playlist";
}

function buildBookmarksHtml(playlistName, videoIds) {
	const CHUNK_SIZE = 50;
	const timestamp = Math.floor(Date.now() / 1000);
	const escapedName = escapeBookmarkHtml(playlistName);
	const links = [];

	for (let start = 0; start < videoIds.length; start += CHUNK_SIZE) {
		const chunk = videoIds.slice(start, start + CHUNK_SIZE);
		const rangeStart = start + 1;
		const rangeEnd = start + chunk.length;
		const ytUrl = `https://www.youtube.com/watch_videos?video_ids=${chunk.map(encodeURIComponent).join(",")}`;
		const label = `${escapedName} (${rangeStart}-${rangeEnd})`;
		links.push(`        <DT><A HREF="${ytUrl}" ADD_DATE="${timestamp}">${label}</A>`);
	}

	return [
		"<!DOCTYPE NETSCAPE-Bookmark-file-1>",
		"<!-- This is an automatically generated file.",
		"     It will be read and overwritten.",
		"     DO NOT EDIT! -->",
		'<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
		`<TITLE>${escapedName}</TITLE>`,
		"<DL><p>",
		`    <DT><H3 ADD_DATE="${timestamp}" LAST_MODIFIED="${timestamp}">${escapedName}</H3>`,
		"    <DL><p>",
		...links,
		"    </DL><p>",
		"</DL><p>",
		""
	].join("\n");
}

function triggerBlobDownload(htmlContent, filename) {
	const blob = new Blob([htmlContent], { type: "text/html;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	document.body.removeChild(a);
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function updatePreviewActionButtons() {
	if (typeof pmSwitchBtn === "undefined")
		return;
	let hasSelection = selectedPreviewPlaylistId !== "" && serverPlaylists.some(pl => pl.id === selectedPreviewPlaylistId);
	let isActive = selectedPreviewPlaylistId === currentPlaylistId;
	let hasPreviewLoaded = previewPlaylistData !== null && previewPlaylistData.id === selectedPreviewPlaylistId;
	let hasVideos = hasPreviewLoaded && Array.isArray(previewPlaylistData.playlist) && previewPlaylistData.playlist.length > 0;

	pmSwitchBtn.disabled = !hasSelection || isActive;
	pmSwitchBtn.textContent = isActive ? "Current Playlist" : "Switch to Playlist";
	pmDuplicateBtn.disabled = !hasSelection;
	pmExportBtn.disabled = !hasSelection || !hasVideos;
	pmRenameBtn.disabled = !hasSelection;
	pmDeleteBtn.disabled = !hasSelection || serverPlaylists.length <= 1;
}

function renderPlaylistPreviewLoading(plMeta) {
	if (typeof pmPreviewTitle === "undefined")
		return;
	pmRenameRow.style.display = "none";
	pmPreviewTitle.textContent = plMeta ? plMeta.name : "-";
	pmPreviewMeta.textContent = plMeta ? `ID: ${plMeta.id} · Loading...` : "";
	pmPreviewList.innerHTML = sanitizePolicy.createHTML("");
	let loadingHint = document.createElement("div");
	loadingHint.className = "pm-empty-hint";
	loadingHint.textContent = "Loading playlist contents...";
	pmPreviewList.appendChild(loadingHint);
	updatePreviewActionButtons();
}

function renderPlaylistPreview(data) {
	if (typeof pmPreviewTitle === "undefined")
		return;
	pmRenameRow.style.display = "none";
	if (!data || !data.id) {
		pmPreviewTitle.textContent = "Select a playlist";
		pmPreviewMeta.textContent = "";
		pmPreviewList.innerHTML = sanitizePolicy.createHTML("");
		updatePreviewActionButtons();
		return;
	}

	pmPreviewTitle.textContent = data.name;
	pmPreviewMeta.textContent = `ID: ${data.id} · ${data.playlist.length} clip(s)`;
	pmPreviewList.innerHTML = sanitizePolicy.createHTML("");
	updatePreviewActionButtons();

	if (data.playlist.length === 0) {
		let emptyHint = document.createElement("div");
		emptyHint.className = "pm-empty-hint";
		emptyHint.textContent = "This playlist is empty.";
		pmPreviewList.appendChild(emptyHint);
		return;
	}

	for (let i = 0; i < data.playlist.length; i++) {
		const entry = data.playlist[i];
		const videoID = entry.vid;

		let row = document.createElement("div");
		row.className = "pm-preview-video";

		let indexEl = document.createElement("span");
		indexEl.className = "pm-preview-index";
		indexEl.textContent = `${i + 1}`;
		row.appendChild(indexEl);

		let thumb = document.createElement("img");
		thumb.className = "pm-preview-thumb";
		thumb.src = `https://i.ytimg.com/vi/${videoID}/default.jpg`;
		row.appendChild(thumb);

		let info = document.createElement("div");
		info.className = "pm-preview-info";
		row.appendChild(info);

		let titleEl = document.createElement("div");
		titleEl.className = "pm-preview-video-title";
		titleEl.textContent = videoID;
		info.appendChild(titleEl);

		let subEl = document.createElement("div");
		subEl.className = "pm-preview-video-sub";
		let tags = [`by ${entry.user}`];
		if (data.has_pin && i === data.playlist.length - 1)
			tags.push("Pinned");
		if (entry.invalid)
			tags.push(`Invalid (${entry.invalid})`);
		subEl.textContent = tags.join(" · ");
		info.appendChild(subEl);

		let cacheData = cacheVideoInfo[videoID];
		if (cacheData === undefined) {
			fetch(`https://noembed.com/embed?dataType=json&url=https://www.youtube.com/watch?v=${videoID}`)
				.then(res => res.json())
				.then(vdata => {
					if (vdata && vdata.title) {
						titleEl.textContent = vdata.title;
						subEl.textContent = `${vdata.author_name} · ${tags.join(" · ")}`;
						cacheVideoInfo[videoID] = { title: vdata.title, author: vdata.author_name };
					}
				})
				.catch(() => {});
		}
		else {
			titleEl.textContent = cacheData.title;
			subEl.textContent = `${cacheData.author} · ${tags.join(" · ")}`;
		}

		pmPreviewList.appendChild(row);
	}
}

function openPlaylistManager() {
	if (typeof playlistManagerMask === "undefined")
		return;
	playlistManagerMask.style.visibility = "visible";
	if (!selectedPreviewPlaylistId || !serverPlaylists.some(pl => pl.id === selectedPreviewPlaylistId))
		selectedPreviewPlaylistId = currentPlaylistId;
	renderPlaylistManagerList();
	if (selectedPreviewPlaylistId) {
		let plMeta = serverPlaylists.find(pl => pl.id === selectedPreviewPlaylistId);
		renderPlaylistPreviewLoading(plMeta);
		sendMsg({"type": "preview_playlist", "id": selectedPreviewPlaylistId});
	}
	sendMsg({"type": "get_playlists"});
}

function closePlaylistManager() {
	if (typeof playlistManagerMask === "undefined")
		return;
	playlistManagerMask.style.visibility = "hidden";
	if (typeof pmRenameRow !== "undefined")
		pmRenameRow.style.display = "none";
}
// on receive WebSocket server msg
function onReceive(e) {
	var msg = JSON.parse(e.data);
	switch (msg.type) {
		case "list":
			if (msg.playlist_id !== undefined && msg.playlist_id !== null)
				currentPlaylistId = msg.playlist_id;
			if (msg.playlist_name !== undefined && msg.playlist_name !== null)
				currentPlaylistName = msg.playlist_name;
			updateActivePlaylistBar();

			playingID = msg.id;
			serverHasPin = msg.pin;
			serverPlaylist = msg.playlist;
			rebuildPlaylist();
			
			if (ytPlayerReady) {
				if (playingID < 0)
					ytPlayer.cueVideoById("0");
				else if (!msg.update_only)
					ytPlayer.cueVideoById(serverPlaylist[playingID].vid);
			}
			if (isPlaylistManagerOpen() && selectedPreviewPlaylistId === currentPlaylistId)
				sendMsg({"type": "preview_playlist", "id": currentPlaylistId});
			break;
			
		case "add":
			playingID = msg.id;
			for (let i = 0; i < msg.list.length; i++)
				serverPlaylist.splice(msg.at + i, 0, msg.list[i]);
			rebuildPlaylist();
			
			if (ytPlayerReady && !msg.update_only)
				ytPlayer.cueVideoById(serverPlaylist[playingID].vid);
			if (isPlaylistManagerOpen() && selectedPreviewPlaylistId === currentPlaylistId)
				sendMsg({"type": "preview_playlist", "id": currentPlaylistId});
			break;
			
		case "remove":
			playingID = msg.id;
			serverPlaylist.splice(msg.at, 1);
			rebuildPlaylist();
			
			if (ytPlayerReady && !msg.update_only) {
				if (playingID >= 0)
					ytPlayer.cueVideoById(serverPlaylist[playingID].vid);
				else
					ytPlayer.cueVideoById("0");
			}
			if (isPlaylistManagerOpen() && selectedPreviewPlaylistId === currentPlaylistId)
				sendMsg({"type": "preview_playlist", "id": currentPlaylistId});
			break;
			
		case "move":
			playingID = msg.id;
			serverPlaylist.splice(msg.to, 0, serverPlaylist.splice(msg.from, 1)[0]);
			rebuildPlaylist();
			
			if (ytPlayerReady && !msg.update_only)
				ytPlayer.cueVideoById(serverPlaylist[playingID].vid);
			if (isPlaylistManagerOpen() && selectedPreviewPlaylistId === currentPlaylistId)
				sendMsg({"type": "preview_playlist", "id": currentPlaylistId});
			break;
			
		case "pin":
			playingID = msg.id;
			if (msg.pin < 0) {
				serverHasPin = false;
			}
			else {
				serverHasPin = true;
				serverPlaylist.splice(serverPlaylist.length - 1, 0, serverPlaylist.splice(msg.pin, 1)[0]);
			}
			rebuildPlaylist();
			if (isPlaylistManagerOpen() && selectedPreviewPlaylistId === currentPlaylistId)
				sendMsg({"type": "preview_playlist", "id": currentPlaylistId});
			break;
			
		case "load":
			if (!ytPlayerReady)
				break;
			
			playingID = msg.id;
			// update playing notation
			for (let i = 0; i < playlistObjs.length; i++)
				updatePlaylistOverlay(i);
			refreshPlaylistCount();
			updatePageTitle();
			
			if (playingID >= 0)
				ytPlayer.cueVideoById(serverPlaylist[playingID].vid);
			else
				ytPlayer.cueVideoById("0");
			break;
			
		case "play":
			if (!ytPlayerReady)
				break;
			if (msg.id != playingID)
				break;
			
			serverPaused = msg.paused;
			serverCallPlayTime = Date.now();
			serverPlayTime = msg.time;
			if (Math.abs(ytPlayer.getCurrentTime() - serverPlayTime) > 0.5) {
				// do not seekTo when already paused
				if (!(serverPaused && ytPlayer.getPlayerState() == YTPlayerState.PAUSED))
					ytPlayer.seekTo(Math.min(serverPlayTime, ytPlayer.getDuration() - 1), true);
			}
			
			serverPlaybackRate = msg.rate;
			if (Math.abs(ytPlayer.getPlaybackRate() - serverPlaybackRate) > 0.01)
				ytPlayer.setPlaybackRate(serverPlaybackRate);
			
			if (serverPaused) {
				if (!isFirstLoad)  // directly pause the video will cause the play event never fires (which means you don't know when to fix the timeline) when there is no ads
					ytPlayer.pauseVideo();
			}
			else
				ytPlayer.playVideo();
			
			break;
			
		case "search":
			searchResultPlaylist = msg.list;
			if (searchResultPlaylist.length == 0) {
				alert("Invalid playlist url!");
				break;
			}
			
			showSearchResult(msg.icon, msg.title, searchResultPlaylist.length + " clip(s)");
			break;
			
		case "playmode":
			if (serverPlayMode != msg.mode) {
				serverPlayMode = msg.mode;
				if (serverPlayMode == PlayMode.LOOP)
					loopButton.classList.add("active");
				else
					loopButton.classList.remove("active");
				
				if (serverPlayMode == PlayMode.RANDOM)
					randomButton.classList.add("active");
				else
					randomButton.classList.remove("active");
			}
			if (serverSelfLoop != msg.self_loop) {
				serverSelfLoop = msg.self_loop;
				ytPlayer.setLoopVideo(serverSelfLoop);
			}
			break;
			
		case "uid":
			selfUserID = msg.id;
			sendMsg({"type": "get_playlists"});
			break;

		case "playlists":
			currentPlaylistId = msg.current_id || "";
			serverPlaylists = msg.list || [];
			{
				let activeMeta = serverPlaylists.find(pl => pl.id === currentPlaylistId);
				if (activeMeta)
					currentPlaylistName = activeMeta.name;
			}
			updateActivePlaylistBar();

			if (isPlaylistManagerOpen()) {
				let selectedExists = serverPlaylists.some(pl => pl.id === selectedPreviewPlaylistId);
				if (!selectedExists) {
					selectedPreviewPlaylistId = currentPlaylistId;
					if (selectedPreviewPlaylistId)
						sendMsg({"type": "preview_playlist", "id": selectedPreviewPlaylistId});
					else
						renderPlaylistPreview(null);
				}
				else if (previewPlaylistData && previewPlaylistData.id === selectedPreviewPlaylistId) {
					let updatedMeta = serverPlaylists.find(pl => pl.id === selectedPreviewPlaylistId);
					if (updatedMeta && previewPlaylistData.name !== updatedMeta.name) {
						previewPlaylistData.name = updatedMeta.name;
						renderPlaylistPreview(previewPlaylistData);
					}
				}
				renderPlaylistManagerList();
				updatePreviewActionButtons();
			}
			break;

		case "playlist_preview":
			previewPlaylistData = msg;
			if (!selectedPreviewPlaylistId || msg.id === selectedPreviewPlaylistId)
				renderPlaylistPreview(msg);
			break;
			
		case "userlist":
			if (userList.length < msg.list.length)
				window.postMessage({"type": "join_sound"});
			else if (userList.length > msg.list.length)
				window.postMessage({"type": "leave_sound"});
			
			userList = msg.list;
			userList.sort(function(a, b) {
				return a.id - b.id;
			});
			
			userListFrame.innerHTML = sanitizePolicy.createHTML("");
			for (let i = 0; i < userList.length; i++) {
				let userElement = document.createElement("div");
				userElement.classList.add("user");
				userElement.innerHTML = sanitizePolicy.createHTML(`[${userList[i].id}] ${userList[i].name}`);
				if (userList[i].id == selfUserID) {
					userElement.classList.add("self");
					nickName = userList[i].name;
				}
				userListFrame.appendChild(userElement);
			}
			break;
			
		case "invalid":
		{
			let updateID = msg.id;
			serverPlaylist[updateID].invalid = msg.by;
			// update overlay text
			if (updateID != playingID)
				updatePlaylistOverlay(updateID);
				
		}	break;
	}
};

// Youtube Player state changed
function onPlayerStateChanged(e) {
	if (playingID < 0) {
		if (e == YTPlayerState.PLAYING)
			ytPlayer.cueVideoById("0");
		return;
	}
	
	switch (e) {
		case YTPlayerState.CUED:
			sendMsg({"type": "ready", "id": playingID});
			isFirstLoad = true;
			break;
		case YTPlayerState.PAUSED:
			if (serverPaused)
				break;
			
			// to avoid pause caused by seeking, delay a little bit and check again if still paused
			setTimeout(function() {
				if (ytPlayer.getPlayerState() == YTPlayerState.PAUSED) {
					sendMsg({"type": "pause", "id": playingID});
				}
			}, 300);
			break;
		case YTPlayerState.ENDED:
			// to avoid autoplay, we need to stop the video before it ends
			// sendMsg({"type": "end", "id": playingID});
			break;
		case YTPlayerState.PLAYING:
			// ignore play events just after the server called play
			let timeNow = Date.now();
			if (timeNow - serverCallPlayTime > 200) {
				if (isFirstLoad || (bufferStartTime > 0 && timeNow - bufferStartTime > 500)) {
					if (serverPaused) {
						ytPlayer.seekTo(serverPlayTime, true);
						ytPlayer.pauseVideo();
					}
					else
						ytPlayer.seekTo(Math.min(serverPlayTime + (Date.now() - serverCallPlayTime) / 1000 * serverPlaybackRate, ytPlayer.getDuration() - 1), true);
				}
				else
					sendMsg({"type": "play", "id": playingID, "time": ytPlayer.getCurrentTime()});
			}
			isFirstLoad = false;
			bufferStartTime = 0;
			break;
		// case YTPlayerState.UNLOADED:
			// break;
		case YTPlayerState.BUFFERING:
			bufferStartTime = Date.now();
			break;
	}
}

// Youtube playback rate changed
function onPlaybackRateChanged(e) {
	if (playingID < 0)
		return;
	if (Math.abs(serverPlaybackRate - e) < 0.01)
		return;
	
	sendMsg({"type": "rate", "rate": e});
}

// Youtube self loop state changed
function onLoopChanged(e) {
	if (playingID < 0)
		return;
	if (e == serverSelfLoop)
		return;
	
	sendMsg({"type": "loop", "state": e});
}

// Youtube video can not play
function onVideoError(e) {
	if (playingID < 0)
		return;
	
	sendMsg({"type": "end", "id": playingID, "error": true});
}



function extractPlaylistId(rawUrl) {
	const urlStr = String(rawUrl || "").trim();
	if (!urlStr)
		return null;
	try {
		const parsed = new URL(urlStr);
		const listParam = parsed.searchParams.get("list");
		if (listParam)
			return listParam;
	}
	catch (e) {}

	const listMatch = urlStr.match(/[?&]list=([A-Za-z0-9_-]+)/);
	if (listMatch)
		return listMatch[1];

	const spMatch = urlStr.match(/\/s_p\/([A-Za-z0-9_-]+)/);
	if (spMatch)
		return spMatch[1];

	if (/^(PL|OLAK5uy_|UU|LL|WL|FL|RD|RDCLAK5uy_)[A-Za-z0-9_-]+$/.test(urlStr))
		return urlStr;

	return null;
}

function extractBalancedJsonAfter(text, patterns) {
	for (const pat of patterns) {
		const re = new RegExp(pat.source, pat.flags.includes("g") ? pat.flags : pat.flags + "g");
		let match;
		while ((match = re.exec(text)) !== null) {
			let idx = match.index + match[0].length;
			while (idx < text.length && /\s/.test(text[idx]))
				idx++;
			if (text[idx] !== "{")
				continue;

			let depth = 0;
			let inString = false;
			let escaped = false;
			for (let i = idx; i < text.length; i++) {
				const ch = text[i];
				if (inString) {
					if (escaped) {
						escaped = false;
					}
					else if (ch === "\\") {
						escaped = true;
					}
					else if (ch === '"') {
						inString = false;
					}
				}
				else {
					if (ch === '"') {
						inString = true;
					}
					else if (ch === "{") {
						depth++;
					}
					else if (ch === "}") {
						depth--;
						if (depth === 0) {
							try {
								return JSON.parse(text.slice(idx, i + 1));
							}
							catch (e) {
								break;
							}
						}
					}
				}
			}
		}
	}
	return null;
}

function extractPlaylistVideosAndToken(data) {
	const videoIds = [];
	let continuation = null;

	function collectItems(items) {
		if (!Array.isArray(items))
			return;
		for (const item of items) {
			if (item && item.lockupViewModel) {
				const lv = item.lockupViewModel;
				if (lv.contentType === undefined || lv.contentType === "LOCKUP_CONTENT_TYPE_VIDEO") {
					const vid = lv.contentId || lv?.rendererContext?.commandContext?.onTap?.innertubeCommand?.watchEndpoint?.videoId;
					if (vid)
						videoIds.push(vid);
				}
			}
			else if (item && item.playlistVideoRenderer) {
				const vid = item.playlistVideoRenderer.videoId;
				if (vid)
					videoIds.push(vid);
			}
			else if (item && item.continuationItemRenderer) {
				const tok = item.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
				if (tok)
					continuation = tok;
			}
			else if (item && item.continuationItemViewModel) {
				const tok = item.continuationItemViewModel?.continuationCommand?.innertubeCommand?.continuationCommand?.token;
				if (tok)
					continuation = tok;
			}
		}
	}

	const secContents = data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents;
	if (Array.isArray(secContents)) {
		for (const sec of secContents) {
			if (sec && sec.itemSectionRenderer) {
				const sub = sec.itemSectionRenderer.contents;
				if (Array.isArray(sub) && sub.length > 0 && sub[0].playlistVideoListRenderer)
					collectItems(sub[0].playlistVideoListRenderer.contents);
				else
					collectItems(sub);
			}
		}
	}

	if (Array.isArray(data?.onResponseReceivedActions)) {
		for (const action of data.onResponseReceivedActions) {
			collectItems(action?.appendContinuationItemsAction?.continuationItems);
		}
	}

	return { videoIds, continuation };
}

async function fetchYouTubePlaylistClient(rawUrl) {
	const playlistId = extractPlaylistId(rawUrl);
	if (!playlistId)
		throw new Error("Invalid playlist URL");

	if (cachePlaylistInfo[playlistId] && cachePlaylistInfo[playlistId].list.length > 0)
		return cachePlaylistInfo[playlistId];

	const res = await fetch(`https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`, {
		credentials: "include"
	});
	if (!res.ok)
		throw new Error(`HTTP ${res.status}`);
	const html = await res.text();

	const initialData = extractBalancedJsonAfter(html, [
		/var\s+ytInitialData\s*=\s*/,
		/window\[['"]ytInitialData['"]\]\s*=\s*/,
		/ytInitialData\s*=\s*/
	]);
	const ytcfg = extractBalancedJsonAfter(html, [/ytcfg\.set\(/]) || {};
	if (!initialData)
		throw new Error("Could not extract ytInitialData");

	const sidebarItems = initialData?.sidebar?.playlistSidebarRenderer?.items || [];
	const primary = sidebarItems[0]?.playlistSidebarPrimaryInfoRenderer || {};
	const playlistTitle =
		primary?.title?.runs?.[0]?.text ||
		initialData?.metadata?.playlistMetadataRenderer?.title ||
		initialData?.header?.playlistHeaderRenderer?.title?.simpleText ||
		playlistId;

	const videoIdList = [];
	const seen = new Set();
	let { videoIds, continuation } = extractPlaylistVideosAndToken(initialData);
	for (const vid of videoIds) {
		if (!seen.has(vid)) {
			seen.add(vid);
			videoIdList.push(vid);
		}
	}

	const apiKey = ytcfg.INNERTUBE_API_KEY;
	const context = ytcfg.INNERTUBE_CONTEXT;
	let pages = 0;
	while (continuation && apiKey && context && pages < 30) {
		pages++;
		const contRes = await fetch(`https://www.youtube.com/youtubei/v1/browse?key=${encodeURIComponent(apiKey)}`, {
			method: "POST",
			credentials: "include",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ context: context, continuation: continuation })
		});
		if (!contRes.ok)
			break;
		const contJson = await contRes.json();
		const nextPage = extractPlaylistVideosAndToken(contJson);
		continuation = nextPage.continuation;
		if (nextPage.videoIds.length === 0)
			break;
		for (const vid of nextPage.videoIds) {
			if (!seen.has(vid)) {
				seen.add(vid);
				videoIdList.push(vid);
			}
		}
	}

	if (videoIdList.length === 0)
		throw new Error("No videos found in playlist");

	const thumbData = primary?.thumbnailRenderer || {};
	let iconUrl = "";
	if (thumbData.playlistCustomThumbnailRenderer) {
		const thumbs = thumbData.playlistCustomThumbnailRenderer.thumbnail?.thumbnails || [];
		iconUrl = thumbs.length > 0 ? thumbs[thumbs.length - 1].url : "";
	}
	else if (thumbData.playlistVideoThumbnailRenderer) {
		const thumbs = thumbData.playlistVideoThumbnailRenderer.thumbnail?.thumbnails || [];
		iconUrl = thumbs.length > 0 ? thumbs[thumbs.length - 1].url : "";
	}
	if (!iconUrl)
		iconUrl = `https://i.ytimg.com/vi/${videoIdList[0]}/mqdefault.jpg`;

	const result = { title: playlistTitle, icon: iconUrl, list: videoIdList };
	cachePlaylistInfo[playlistId] = result;
	return result;
}

function showSearchResult(imageUrl, title, author) {
	$searchResultImg.src = imageUrl;
	$searchResultTitle.innerHTML = sanitizePolicy.createHTML(title);
	$searchResultAuthor.innerHTML = sanitizePolicy.createHTML(author);
	$searchResultPreview.innerHTML = sanitizePolicy.createHTML("");
	playlistPreviewItems = [];
	
	for (let i = 0; i < searchResultPlaylist.length; i++) {
		const videoID = searchResultPlaylist[i];
		let previewObj = document.createElement("button");
		previewObj.className = "playlist-preview-item active";
		previewObj.addEventListener("click", function() {
			if (playlistPreviewItems[i].classList.contains("active"))
				playlistPreviewItems[i].classList.remove("active");
			else
				playlistPreviewItems[i].classList.add("active");
		});
		// write video title
		let cacheData = cacheVideoInfo[videoID];
		if (cacheData === undefined) {
			fetch(`https://noembed.com/embed?dataType=json&url=https://www.youtube.com/watch?v=${videoID}`)
				.then(res => res.json())
				.then(data => {
					previewObj.title = data.title;
					// cache data for less html request
					cacheVideoInfo[videoID] = { title: data.title, author: data.author_name };
				});
		}
		else
			previewObj.title = cacheData.title;
		
		$searchResultPreview.appendChild(previewObj);
			
			let img = document.createElement("img");
			img.src = `https://i.ytimg.com/vi/${videoID}/default.jpg`;
			img.className = "search-result-img";
			previewObj.appendChild(img);
		
		playlistPreviewItems.push(previewObj);
	}
	
	if (typeof addSongsEmptyHint !== "undefined")
		addSongsEmptyHint.style.display = "none";
	$searchResultFrame.style.display = "flex";
	$searchResultFrame.style.visibility = "visible";
	openAddSongsModal();
}

function getParameterValue(parameterName) {
	var params = {};
    var query = window.location.search.substring(1);
    var vars = query.split('&');
    for (var i = 0; i < vars.length; i++) {
        var pair = vars[i].split('=');
		params[decodeURIComponent(pair[0])] = decodeURIComponent(pair[1]);
    }
	return params;
}
var urlParams = getParameterValue();
var watchTogetherIP = urlParams["watchTogetherIP"];
var nickName = urlParams["nickname"];
if (watchTogetherIP != null) {
	window.addEventListener("message", (event) => {
		let msg = event.data;
		switch (msg.type) {
			case "init_volume":
				soundSlider.value = msg.value;
				soundVolumeText.innerHTML = sanitizePolicy.createHTML(`${msg.value}%`);
				break;
			case "init_opacity":
				if (typeof addSongsOpacitySlider !== "undefined") {
					let clamped = Math.max(20, Math.min(100, Math.round(msg.value)));
					addSongsOpacitySlider.value = clamped;
					addSongsOpacityText.textContent = `${clamped}%`;
					addSongsModal.style.opacity = clamped / 100;
				}
				break;
			case "export_bookmarks_fallback":
				triggerBlobDownload(msg.html, msg.filename);
				break;
		}
	});
	// Inject some HTML elements =======================================================
	
	var userListFrame = document.createElement("div");
	userListFrame.id = "user-list";
	
	var renameFrame = document.createElement("div");
	renameFrame.id = "rename-frame";
	
		let renameInput = document.createElement("textarea");
		renameInput.id = "rename-input";
		renameInput.value = nickName;
		renameInput.addEventListener("keydown", function(e) {
			e.stopPropagation();
			if (e.key === "Enter") {
				e.preventDefault();
				renameButton.click();
			}
		});
		renameFrame.appendChild(renameInput);
		
		let renameButton = document.createElement("button");
		renameButton.id = "rename-button";
		renameButton.innerHTML = sanitizePolicy.createHTML("rename");
		renameButton.addEventListener("click", function() {
			if (renameInput.value != nickName)
				sendMsg({"type": "name", "name": renameInput.value});
		});
		renameFrame.appendChild(renameButton);
	
	var foldUserListButton = document.createElement("button");
	foldUserListButton.id = "fold-user-button";
	foldUserListButton.innerHTML = sanitizePolicy.createHTML("﹀");
	foldUserListButton.style.bottom = "200px";
	foldUserListButton.addEventListener("click", function() {
		if (userListFolded) {
			foldUserListButton.innerHTML = sanitizePolicy.createHTML("﹀");
			userListFrame.style.visibility = "visible";
			renameFrame.style.visibility = "visible";
			foldUserListButton.style.bottom = "200px";
			userListFolded = false;
		}
		else {
			foldUserListButton.innerHTML = sanitizePolicy.createHTML("︿");
			userListFrame.style.visibility = "hidden";
			renameFrame.style.visibility = "hidden";
			foldUserListButton.style.bottom = "0";
			userListFolded = true;
		}
	});
	
	let settingButton = document.createElement("button");
	settingButton.id = "setting-button";
	settingButton.innerHTML = sanitizePolicy.createHTML("⚙︎");
	settingButton.addEventListener("click", function() {
		settingFrame.style.visibility = "visible";
	});
	
	var settingFrame = document.createElement("button");
	settingFrame.className = "mask-button";
	settingFrame.style.visibility = "hidden";
	settingFrame.addEventListener("click", function(e) {
		e.stopPropagation();
		settingFrame.style.visibility = "hidden";
	});
	
		let settingPanel = document.createElement("div");
		settingPanel.id = "setting-panel";
		settingPanel.onclick = function(e) { e.stopPropagation(); }
		settingFrame.appendChild(settingPanel);
		
			let soundSliderTitle = document.createElement("h3");
			soundSliderTitle.innerHTML = sanitizePolicy.createHTML("System Sound Volume");
			soundSliderTitle.style.color = "#fff";
			settingPanel.appendChild(soundSliderTitle);
			
			let soundSlider = document.createElement("input");
			soundSlider.type = "range";
			soundSlider.className = "slider";
			soundSlider.min = "0";
			soundSlider.max = "100";
			soundSlider.value = "40";
			soundSlider.oninput = function(e) {
				soundVolumeText.innerHTML = sanitizePolicy.createHTML(`${this.value}%`);
				window.postMessage({"type": "sound_volume", "value": this.value});
			}
			settingPanel.appendChild(soundSlider);
		
			var soundVolumeText = document.createElement("span");
			soundVolumeText.innerHTML = sanitizePolicy.createHTML("40%");
			soundVolumeText.style.color = "#fff";
			settingPanel.appendChild(soundVolumeText);
	
	var $ipInfo = document.createElement("label");
	$ipInfo.id = "connecting-ip";

	var activePlaylistBar = document.createElement("div");
	activePlaylistBar.id = "active-playlist-bar";

		var activePlaylistNameText = document.createElement("span");
		activePlaylistNameText.id = "active-playlist-name";
		activePlaylistNameText.textContent = "Playlist: -";
		activePlaylistBar.appendChild(activePlaylistNameText);

		let activePlaylistActions = document.createElement("div");
		activePlaylistActions.id = "active-playlist-actions";
		activePlaylistBar.appendChild(activePlaylistActions);

			var addSongsButton = document.createElement("button");
			addSongsButton.id = "add-songs-button";
			addSongsButton.textContent = "Add Songs";
			addSongsButton.addEventListener("click", function() {
				toggleAddSongsModal();
			});
			activePlaylistActions.appendChild(addSongsButton);

			let managePlaylistsButton = document.createElement("button");
			managePlaylistsButton.id = "manage-playlists-button";
			managePlaylistsButton.textContent = "Playlists";
			managePlaylistsButton.addEventListener("click", function() {
				openPlaylistManager();
			});
			activePlaylistActions.appendChild(managePlaylistsButton);

	var playlistManagerMask = document.createElement("div");
	playlistManagerMask.id = "playlist-manager-mask";
	playlistManagerMask.style.visibility = "hidden";
	playlistManagerMask.addEventListener("click", function(e) {
		if (e.target === playlistManagerMask)
			closePlaylistManager();
	});

		let pmPanel = document.createElement("div");
		pmPanel.id = "playlist-manager-panel";
		pmPanel.addEventListener("click", function(e) { e.stopPropagation(); });
		playlistManagerMask.appendChild(pmPanel);

			let pmHeader = document.createElement("div");
			pmHeader.id = "pm-header";
			pmPanel.appendChild(pmHeader);

				let pmHeaderTitle = document.createElement("h2");
				pmHeaderTitle.id = "pm-header-title";
				pmHeaderTitle.textContent = "Playlist Manager";
				pmHeader.appendChild(pmHeaderTitle);

				let pmCloseBtn = document.createElement("button");
				pmCloseBtn.id = "pm-close-button";
				pmCloseBtn.textContent = "✕";
				pmCloseBtn.addEventListener("click", closePlaylistManager);
				pmHeader.appendChild(pmCloseBtn);

			let pmBody = document.createElement("div");
			pmBody.id = "pm-body";
			pmPanel.appendChild(pmBody);

				let pmListColumn = document.createElement("div");
				pmListColumn.id = "pm-list-column";
				pmBody.appendChild(pmListColumn);

					let pmCreateBox = document.createElement("div");
					pmCreateBox.id = "pm-create-box";
					pmListColumn.appendChild(pmCreateBox);

						let pmNewNameInput = document.createElement("input");
						pmNewNameInput.id = "pm-new-name-input";
						pmNewNameInput.type = "text";
						pmNewNameInput.placeholder = "New playlist name...";
						pmNewNameInput.addEventListener("keydown", function(e) {
							e.stopPropagation();
							if (e.key === "Enter")
								pmCreateEmptyBtn.click();
						});
						pmCreateBox.appendChild(pmNewNameInput);

						let pmCreateEmptyBtn = document.createElement("button");
						pmCreateEmptyBtn.className = "pm-action-btn primary";
						pmCreateEmptyBtn.textContent = "+ New";
						pmCreateEmptyBtn.addEventListener("click", function() {
							let name = pmNewNameInput.value.trim();
							if (!name) {
								alert("Please enter a playlist name.");
								return;
							}
							sendMsg({"type": "create_playlist", "name": name});
							pmNewNameInput.value = "";
						});
						pmCreateBox.appendChild(pmCreateEmptyBtn);

					var pmPlaylistList = document.createElement("div");
					pmPlaylistList.id = "pm-playlist-list";
					pmListColumn.appendChild(pmPlaylistList);

				let pmPreviewColumn = document.createElement("div");
				pmPreviewColumn.id = "pm-preview-column";
				pmBody.appendChild(pmPreviewColumn);

					let pmPreviewHeader = document.createElement("div");
					pmPreviewHeader.id = "pm-preview-header";
					pmPreviewColumn.appendChild(pmPreviewHeader);

						let pmPreviewTitleRow = document.createElement("div");
						pmPreviewTitleRow.id = "pm-preview-title-row";
						pmPreviewHeader.appendChild(pmPreviewTitleRow);

							let pmPreviewTitleInfo = document.createElement("div");
							pmPreviewTitleRow.appendChild(pmPreviewTitleInfo);

								var pmPreviewTitle = document.createElement("h3");
								pmPreviewTitle.id = "pm-preview-title";
								pmPreviewTitle.textContent = "Select a playlist";
								pmPreviewTitleInfo.appendChild(pmPreviewTitle);

								var pmPreviewMeta = document.createElement("div");
								pmPreviewMeta.id = "pm-preview-meta";
								pmPreviewTitleInfo.appendChild(pmPreviewMeta);

							let pmPreviewActions = document.createElement("div");
							pmPreviewActions.id = "pm-preview-actions";
							pmPreviewTitleRow.appendChild(pmPreviewActions);

								var pmSwitchBtn = document.createElement("button");
								pmSwitchBtn.className = "pm-action-btn primary";
								pmSwitchBtn.textContent = "Switch to Playlist";
								pmSwitchBtn.addEventListener("click", function() {
									if (!selectedPreviewPlaylistId || selectedPreviewPlaylistId === currentPlaylistId)
										return;
									sendMsg({"type": "switch_playlist", "id": selectedPreviewPlaylistId});
								});
								pmPreviewActions.appendChild(pmSwitchBtn);

								var pmDuplicateBtn = document.createElement("button");
								pmDuplicateBtn.className = "pm-action-btn";
								pmDuplicateBtn.textContent = "Duplicate";
								pmDuplicateBtn.title = "Duplicate this playlist with 'Copy - ' prefix";
								pmDuplicateBtn.addEventListener("click", function() {
									if (!selectedPreviewPlaylistId)
										return;
									sendMsg({"type": "duplicate_playlist", "id": selectedPreviewPlaylistId});
								});
								pmPreviewActions.appendChild(pmDuplicateBtn);

								var pmExportBtn = document.createElement("button");
								pmExportBtn.className = "pm-action-btn";
								pmExportBtn.textContent = "Export";
								pmExportBtn.title = "Export as YouTube bookmark HTML (50 videos per URL)";
								pmExportBtn.addEventListener("click", function() {
									if (!previewPlaylistData || previewPlaylistData.id !== selectedPreviewPlaylistId || previewPlaylistData.playlist.length === 0)
										return;
									const videoIds = previewPlaylistData.playlist.map(item => item.vid);
									const html = buildBookmarksHtml(previewPlaylistData.name, videoIds);
									const filename = `${sanitizeDownloadFilename(previewPlaylistData.name)}.html`;
									window.postMessage({
										type: "export_bookmarks",
										html: html,
										filename: filename
									});
								});
								pmPreviewActions.appendChild(pmExportBtn);

								var pmRenameBtn = document.createElement("button");
								pmRenameBtn.className = "pm-action-btn";
								pmRenameBtn.textContent = "Rename";
								pmRenameBtn.addEventListener("click", function() {
									if (!selectedPreviewPlaylistId)
										return;
									let plMeta = serverPlaylists.find(pl => pl.id === selectedPreviewPlaylistId);
									pmRenameInput.value = plMeta ? plMeta.name : "";
									pmRenameRow.style.display = "flex";
									pmRenameInput.focus();
								});
								pmPreviewActions.appendChild(pmRenameBtn);

								var pmDeleteBtn = document.createElement("button");
								pmDeleteBtn.className = "pm-action-btn danger";
								pmDeleteBtn.textContent = "Delete";
								pmDeleteBtn.addEventListener("click", function() {
									if (!selectedPreviewPlaylistId || serverPlaylists.length <= 1)
										return;
									let plMeta = serverPlaylists.find(pl => pl.id === selectedPreviewPlaylistId);
									let plName = plMeta ? plMeta.name : selectedPreviewPlaylistId;
									if (confirm(`Delete playlist "${plName}"?`))
										sendMsg({"type": "delete_playlist", "id": selectedPreviewPlaylistId});
								});
								pmPreviewActions.appendChild(pmDeleteBtn);

						var pmRenameRow = document.createElement("div");
						pmRenameRow.id = "pm-rename-row";
						pmPreviewHeader.appendChild(pmRenameRow);

							let pmRenameInput = document.createElement("input");
							pmRenameInput.id = "pm-rename-input";
							pmRenameInput.type = "text";
							pmRenameInput.placeholder = "Enter new playlist name...";
							pmRenameInput.addEventListener("keydown", function(e) {
								e.stopPropagation();
								if (e.key === "Enter")
									pmRenameSaveBtn.click();
								else if (e.key === "Escape")
									pmRenameRow.style.display = "none";
							});
							pmRenameRow.appendChild(pmRenameInput);

							let pmRenameSaveBtn = document.createElement("button");
							pmRenameSaveBtn.className = "pm-action-btn primary";
							pmRenameSaveBtn.textContent = "Save";
							pmRenameSaveBtn.addEventListener("click", function() {
								let newName = pmRenameInput.value.trim();
								if (!newName) {
									alert("Playlist name cannot be empty.");
									return;
								}
								sendMsg({"type": "rename_playlist", "id": selectedPreviewPlaylistId, "name": newName});
								pmRenameRow.style.display = "none";
							});
							pmRenameRow.appendChild(pmRenameSaveBtn);

							let pmRenameCancelBtn = document.createElement("button");
							pmRenameCancelBtn.className = "pm-action-btn";
							pmRenameCancelBtn.textContent = "Cancel";
							pmRenameCancelBtn.addEventListener("click", function() {
								pmRenameRow.style.display = "none";
							});
							pmRenameRow.appendChild(pmRenameCancelBtn);

					var pmPreviewList = document.createElement("div");
					pmPreviewList.id = "pm-preview-list";
					pmPreviewColumn.appendChild(pmPreviewList);
	
	let playlistControlFrame = document.createElement("div");
	playlistControlFrame.id = "playlist-control";
	
		let leftControlArea = document.createElement("div");
		playlistControlFrame.appendChild(leftControlArea);
		
			let whereButton = document.createElement("button");
			whereButton.className = "playlist-control-button";
			whereButton.innerHTML = sanitizePolicy.createHTML("where");
			whereButton.addEventListener("click", function() {
				if (playingID < 0)
					return;
				playlistObjs[playingID].obj.scrollIntoView({
					behavior: "smooth",
					block: "nearest"
				});
			});
			leftControlArea.appendChild(whereButton);
		
			let nextButton = document.createElement("button");
			nextButton.className = "playlist-control-button";
			nextButton.innerHTML = sanitizePolicy.createHTML("next");
			nextButton.addEventListener("click", function() {
				if (playingID < 0)
					return;
				sendMsg({"type": "load", "id": playingID + 1});
			});
			leftControlArea.appendChild(nextButton);
		
			let clearButton = document.createElement("button");
			clearButton.className = "playlist-control-button";
			clearButton.innerHTML = sanitizePolicy.createHTML("clear");
			clearButton.addEventListener("click", function() {
				sendMsg({"type": "clear"});
			});
			leftControlArea.appendChild(clearButton);
		
		let rightControlArea = document.createElement("div");
		playlistControlFrame.appendChild(rightControlArea);
	
			var loopButton = document.createElement("button");
			loopButton.className = "playlist-control-button";
			loopButton.innerHTML = sanitizePolicy.createHTML("loop");
			loopButton.addEventListener("click", function() {
				if (serverPlayMode == PlayMode.LOOP)
					sendMsg({"type": "playmode", "mode": PlayMode.DEFAULT});
				else
					sendMsg({"type": "playmode", "mode": PlayMode.LOOP});
			});
			rightControlArea.appendChild(loopButton);
		
			var randomButton = document.createElement("button");
			randomButton.className = "playlist-control-button";
			randomButton.innerHTML = sanitizePolicy.createHTML("random");
			randomButton.addEventListener("click", function() {
				if (serverPlayMode == PlayMode.RANDOM)
					sendMsg({"type": "playmode", "mode": PlayMode.DEFAULT});
				else
					sendMsg({"type": "playmode", "mode": PlayMode.RANDOM});
			});
			rightControlArea.appendChild(randomButton);
	
	var $playlistContainer = document.createElement("div");
	$playlistContainer.id = "playlist";
	
	var playlistCountInfo = document.createElement("div");
	playlistCountInfo.id = "playlist-count-text";
	playlistCountInfo.innerHTML = sanitizePolicy.createHTML("- / 0");
	
	let searchField = document.createElement("div");
	searchField.id = "search-field";
	
		var $urlInputLabel = document.createElement("h3");
		$urlInputLabel.for = "url-input";
		$urlInputLabel.innerHTML = sanitizePolicy.createHTML("Youtube URL:");
		searchField.appendChild($urlInputLabel);
		
		var $urlInput = document.createElement("textarea");
		$urlInput.id = "url-input";
		$urlInput.rows = "1";
		$urlInput.placeholder = "Paste YouTube video or playlist URL...";
		$urlInput.addEventListener("keydown", function(e) {
			e.stopPropagation();
		});
		searchField.appendChild($urlInput);
		
		var $searchVideoButton = document.createElement("button");
		$searchVideoButton.id = "video-button";
		$searchVideoButton.className = "search-button";
		$searchVideoButton.innerHTML = sanitizePolicy.createHTML("Video");
		$searchVideoButton.addEventListener("click", function() {
			try {
				var vID = $urlInput.value.match(/youtu(?:.*\/v\/|.*v\=|\.be\/)([A-Za-z0-9_\-]{11})/)[1];
			}
			catch (e) {
				alert("Invalid video url!");
				return;
			}
			if (vID === undefined) {
				alert("Invalid video url!");
				return;
			}
			
			var imageUrl = "https://i.ytimg.com/vi/" + vID + "/mqdefault.jpg";
			var cacheData = cacheVideoInfo[vID];
			if (cacheData === undefined) {
				fetch(`https://noembed.com/embed?dataType=json&url=${$urlInput.value}`)
					.then(res => res.json())
					.then(data => {
						// cache data for less html request
						cacheVideoInfo[vID] = { title: data.title, author: data.author_name };
						
						searchResultPlaylist = [vID];
						showSearchResult(imageUrl, data.title, data.author_name);
					});
			}
			else {
				searchResultPlaylist = [vID];
				showSearchResult(imageUrl, cacheData.title, cacheData.author);
			}
			$urlInput.value = "";
		});
		searchField.appendChild($searchVideoButton);
		
		var $searchPlaylistButton = document.createElement("button");
		$searchPlaylistButton.id = "playlist-button";
		$searchPlaylistButton.className = "search-button";
		$searchPlaylistButton.innerHTML = sanitizePolicy.createHTML("Playlist");
		$searchPlaylistButton.addEventListener("click", async function() {
			const rawUrl = $urlInput.value;
			$urlInput.value = "";
			$searchPlaylistButton.disabled = true;
			$searchPlaylistButton.textContent = "Loading...";
			try {
				const plData = await fetchYouTubePlaylistClient(rawUrl);
				searchResultPlaylist = plData.list;
				showSearchResult(plData.icon, plData.title, searchResultPlaylist.length + " clip(s)");
			}
			catch (err) {
				console.error("[WatchTogether] playlist fetch error:", err);
				alert("Invalid playlist url!");
			}
			finally {
				$searchPlaylistButton.disabled = false;
				$searchPlaylistButton.textContent = "Playlist";
			}
		});
		searchField.appendChild($searchPlaylistButton);
	
	var $searchResultFrame = document.createElement("div");
	$searchResultFrame.id = "search-result";
	
		var $searchResultBasic = document.createElement("div");
		$searchResultBasic.id = "search-result-basic";
		$searchResultFrame.appendChild($searchResultBasic);
			
			var $searchResultImg = document.createElement("img");
			$searchResultImg.className = "search-result-img";
			$searchResultBasic.appendChild($searchResultImg);
			
			var $searchResultTitle = document.createElement("p");
			$searchResultTitle.className = "search-result-text bold";
			$searchResultBasic.appendChild($searchResultTitle);
			
			var $searchResultAuthor = document.createElement("p");
			$searchResultAuthor.className = "search-result-text";
			$searchResultBasic.appendChild($searchResultAuthor);
			
			let addVideoOperationFrame = document.createElement("button");
			addVideoOperationFrame.className = "search-operation";
			addVideoOperationFrame.disabled = true;
			$searchResultBasic.appendChild(addVideoOperationFrame);
		
				let addVideoButton = document.createElement("button");
				addVideoButton.className = "search-operation-button";
				addVideoButton.innerHTML = sanitizePolicy.createHTML("Add Video(s)");
				addVideoButton.addEventListener("click", function() {
					let tempList = [];
					for (let i = 0; i < playlistPreviewItems.length; i++) {
						if (playlistPreviewItems[i].classList.contains("active"))
							tempList.push(searchResultPlaylist[i]);
					}
					sendMsg({"type": "add", "vid": tempList, "mode": 0});
				});
				addVideoOperationFrame.appendChild(addVideoButton);
			
				let addNextVideoButton = document.createElement("button");
				addNextVideoButton.className = "search-operation-button";
				addNextVideoButton.innerHTML = sanitizePolicy.createHTML("Insert Next Video(s)");
				addNextVideoButton.addEventListener("click", function() {
					if (serverHasPin && playingID == serverPlaylist.length - 1) {
						alert("Can not insert videos next to the pinned video!");
						return;
					}
					
					let tempList = [];
					for (let i = 0; i < playlistPreviewItems.length; i++) {
						if (playlistPreviewItems[i].classList.contains("active"))
							tempList.push(searchResultPlaylist[i]);
					}
					sendMsg({"type": "add", "vid": tempList, "mode": 1});
				});
				addVideoOperationFrame.appendChild(addNextVideoButton);
			
				let interruptVideoButton = document.createElement("button");
				interruptVideoButton.className = "search-operation-button";
				interruptVideoButton.innerHTML = sanitizePolicy.createHTML("Interrupt Video(s)");
				interruptVideoButton.addEventListener("click", function() {
					let tempList = [];
					for (let i = 0; i < playlistPreviewItems.length; i++) {
						if (playlistPreviewItems[i].classList.contains("active"))
							tempList.push(searchResultPlaylist[i]);
					}
					sendMsg({"type": "add", "vid": tempList, "mode": 2});
				});
				addVideoOperationFrame.appendChild(interruptVideoButton);
			
			let playlistOperationFrame = document.createElement("button");
			playlistOperationFrame.className = "search-operation selection-group";
			playlistOperationFrame.disabled = true;
			$searchResultBasic.appendChild(playlistOperationFrame);
		
				let selectAllButton = document.createElement("button");
				selectAllButton.className = "search-operation-button selection";
				selectAllButton.innerHTML = sanitizePolicy.createHTML("Select All");
				selectAllButton.addEventListener("click", function() {
					for (let i = 0; i < playlistPreviewItems.length; i++)
						playlistPreviewItems[i].classList.add("active");
				});
				playlistOperationFrame.appendChild(selectAllButton);
			
				let deselectAllButton = document.createElement("button");
				deselectAllButton.className = "search-operation-button selection";
				deselectAllButton.innerHTML = sanitizePolicy.createHTML("Deselect All");
				deselectAllButton.addEventListener("click", function() {
					for (let i = 0; i < playlistPreviewItems.length; i++)
						playlistPreviewItems[i].classList.remove("active");
				});
				playlistOperationFrame.appendChild(deselectAllButton);
		
		var $searchResultPreview = document.createElement("div");
		$searchResultPreview.id = "playlist-preview";
		$searchResultFrame.appendChild($searchResultPreview);

	var addSongsModal = document.createElement("div");
	addSongsModal.id = "add-songs-modal";

		let addSongsHeader = document.createElement("div");
		addSongsHeader.id = "add-songs-header";
		addSongsModal.appendChild(addSongsHeader);

			let addSongsHeaderTitle = document.createElement("h2");
			addSongsHeaderTitle.id = "add-songs-header-title";
			addSongsHeaderTitle.textContent = "Add Songs";
			addSongsHeader.appendChild(addSongsHeaderTitle);

			let addSongsCloseBtn = document.createElement("button");
			addSongsCloseBtn.id = "add-songs-close-button";
			addSongsCloseBtn.textContent = "✕";
			addSongsCloseBtn.addEventListener("click", closeAddSongsModal);
			addSongsHeader.appendChild(addSongsCloseBtn);

		let addSongsBody = document.createElement("div");
		addSongsBody.id = "add-songs-body";
		addSongsModal.appendChild(addSongsBody);

			addSongsBody.appendChild(searchField);

			var addSongsEmptyHint = document.createElement("div");
			addSongsEmptyHint.id = "add-songs-empty-hint";
			addSongsEmptyHint.textContent = "Paste a YouTube video or playlist URL above and click Video or Playlist.";
			addSongsBody.appendChild(addSongsEmptyHint);

			addSongsBody.appendChild($searchResultFrame);

		let addSongsFooter = document.createElement("div");
		addSongsFooter.id = "add-songs-footer";
		addSongsModal.appendChild(addSongsFooter);

			let addSongsOpacityLabel = document.createElement("label");
			addSongsOpacityLabel.htmlFor = "add-songs-opacity-slider";
			addSongsOpacityLabel.textContent = "Opacity";
			addSongsFooter.appendChild(addSongsOpacityLabel);

			var addSongsOpacitySlider = document.createElement("input");
			addSongsOpacitySlider.id = "add-songs-opacity-slider";
			addSongsOpacitySlider.type = "range";
			addSongsOpacitySlider.min = "20";
			addSongsOpacitySlider.max = "100";
			addSongsOpacitySlider.value = "100";
			addSongsOpacitySlider.addEventListener("input", function() {
				addSongsOpacityText.textContent = `${this.value}%`;
				addSongsModal.style.opacity = this.value / 100;
				window.postMessage({"type": "add_songs_opacity", "value": Number(this.value)});
			});
			addSongsFooter.appendChild(addSongsOpacitySlider);

			var addSongsOpacityText = document.createElement("span");
			addSongsOpacityText.id = "add-songs-opacity-text";
			addSongsOpacityText.textContent = "100%";
			addSongsFooter.appendChild(addSongsOpacityText);
		
	
	var rightClickMenu = document.createElement("div");
	rightClickMenu.id = "right-click-menu";
	
		let copyURLButton = document.createElement("button");
		copyURLButton.innerHTML = sanitizePolicy.createHTML("Copy URL");
		copyURLButton.className = "right-click-menu-item";
		copyURLButton.addEventListener("click", function(e) {
			e.stopPropagation();
			onClickOutside(e);
			
			const el = document.createElement("textarea");
			el.value = `https://www.youtube.com/watch?v=${serverPlaylist[rightClickVideoIdx].vid}`;
			document.body.appendChild(el);
			el.select();
			document.execCommand("copy");
			document.body.removeChild(el);
			
			setTimeout(() => {alert("Video URL Copied!");}, 10);
		});
		rightClickMenu.appendChild(copyURLButton);
	
		var pinBottomButton = document.createElement("button");
		pinBottomButton.className = "right-click-menu-item";
		pinBottomButton.addEventListener("click", function(e) {
			e.stopPropagation();
			onClickOutside(e);
			
			if (serverHasPin && rightClickVideoIdx == playlistObjs.length - 1)
				sendMsg({"type": "pin", "id": -1});
			else
				sendMsg({"type": "pin", "id": rightClickVideoIdx});
		});
		rightClickMenu.appendChild(pinBottomButton);
	
		var moveToNextButton = document.createElement("button");
		moveToNextButton.innerHTML = sanitizePolicy.createHTML("Move to next");
		moveToNextButton.className = "right-click-menu-item";
		moveToNextButton.addEventListener("click", function(e) {
			e.stopPropagation();
			onClickOutside(e);
			
			if (playingID < 0 || playingID == rightClickVideoIdx)
				return;
			
			let targetID = rightClickVideoIdx < playingID ? playingID : playingID + 1;
			sendMsg({"type": "move", "from": rightClickVideoIdx, "to": targetID});
		});
		rightClickMenu.appendChild(moveToNextButton);
	
		var interruptButton = document.createElement("button");
		interruptButton.innerHTML = sanitizePolicy.createHTML("Interrupt");
		interruptButton.className = "right-click-menu-item";
		interruptButton.addEventListener("click", function(e) {
			e.stopPropagation();
			onClickOutside(e);
			
			let targetID = playingID < 0 ? rightClickVideoIdx : playingID;
			if (targetID > rightClickVideoIdx)
				targetID--;
			sendMsg({"type": "move", "from": rightClickVideoIdx, "to": targetID, "interrupt": true});
		});
		rightClickMenu.appendChild(interruptButton);
		
	// =================================================================================
	
	document.addEventListener("keydown", function(event) {
		if (event.code == "Escape") {
			if (isPlaylistManagerOpen()) {
				closePlaylistManager();
				return;
			}
			if (isAddSongsOpen()) {
				closeAddSongsModal();
				return;
			}
		}
		if (event.code == "KeyN" || event.code == "KeyI" || event.code == "KeyT") {  // Shift+N / I / T on youtube is nextVideo / miniPlayer / sizeControl
			let tag = document.activeElement ? document.activeElement.tagName.toLowerCase() : "";
			if (tag == "textarea" || tag == "input")
				return;
			
			event.preventDefault();
			event.stopPropagation();
		}
	});
	window.addEventListener("load", () => {
		$ipInfo.innerHTML = sanitizePolicy.createHTML("Connecting to " + watchTogetherIP);

		ws = new WebSocket("wss://" + watchTogetherIP);
		ws.onopen = onConnected;
		ws.onerror = onServerClosed; //onConnectFailed;
		ws.onclose = onServerClosed;
		ws.onmessage = onReceive;
	});
	window.onbeforeunload = function() {
		if (ws !== undefined) {
			selfClosing = true;
			ws.close();
		}
	}
	
	initCheck = setInterval(() => {
		startTitleGuard();
		updatePageTitle();
		ytPlayer = document.getElementById("movie_player");
		if (ytPlayer != undefined && !ytPlayerReady) {
			ytPlayer.addEventListener("onStateChange", onPlayerStateChanged);
			ytPlayer.addEventListener("onPlaybackRateChange", onPlaybackRateChanged);
			ytPlayer.addEventListener("onLoopChange", onLoopChanged);
			ytPlayer.addEventListener("onError", onVideoError);
			ytPlayer.loadVideoById("0");
			ytPlayerReady = true;
		}
		htmlVideo = document.getElementsByTagName("video")[0];
		
		let topBar = document.getElementById("masthead-container");
		let rightFrame = document.getElementById("related");
		let belowFrame = document.getElementById("below");
		let nextButton = document.getElementsByClassName("ytp-next-button")[0];
		let miniPlayerButton = document.getElementsByClassName("ytp-miniplayer-button")[0];
		let sizeControlButton = document.getElementsByClassName("ytp-size-button")[0];
		if (!ytPlayer || !htmlVideo || !rightFrame || !topBar || !belowFrame)
			return;
		
		document.body.appendChild(foldUserListButton);
		document.body.appendChild(userListFrame);
		document.body.appendChild(renameFrame);
		document.body.appendChild(settingButton);
		document.body.appendChild(settingFrame);
		document.body.appendChild(playlistManagerMask);
		document.body.appendChild(addSongsModal);
		
		topBar.innerHTML = sanitizePolicy.createHTML("");
		topBar.appendChild($ipInfo);
		topBar.appendChild(rightClickMenu);
		
		let tmpElement = rightFrame;
		rightFrame = rightFrame.parentElement;
		rightFrame.removeChild(tmpElement);
		rightFrame.appendChild(activePlaylistBar);
		rightFrame.appendChild(playlistControlFrame);
		rightFrame.appendChild($playlistContainer);
		rightFrame.appendChild(playlistCountInfo);
		
		belowFrame.style.visibility = "hidden";
		
		nextButton?.parentElement.removeChild(nextButton);
		miniPlayerButton?.parentElement.removeChild(miniPlayerButton);
		sizeControlButton?.parentElement.removeChild(sizeControlButton);
		
		// stop the video before it ends to avoid autoplay
		htmlVideo.ontimeupdate = () => {
			if (ytPlayer.getPlayerState() == YTPlayerState.PLAYING && htmlVideo.duration - htmlVideo.currentTime < 0.5) {
				sendMsg({"type": "end", "id": playingID});
				ytPlayer.cancelPlayback();
			}
		}
		
		clearInterval(initCheck);
	}, 100);
}