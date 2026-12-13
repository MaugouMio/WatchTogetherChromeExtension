import os, sys

try:
	import websockets
except:
	os.system("pip3 install websockets")
	import websockets

import ssl
import asyncio
import json
import time
import random
import re
import uuid
import urllib.parse
import urllib.request


PLAYMODE = {
	"DEFAULT": 0,
	"LOOP": 1,
	"RANDOM": 2
}

YT_HEADERS = {
	"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
	"Accept-Language": "en-US,en;q=0.9",
}

def extract_playlist_id(url):
	url = str(url or "").strip()
	parsed = urllib.parse.urlparse(url)
	qs = urllib.parse.parse_qs(parsed.query)
	if "list" in qs and qs["list"]:
		return qs["list"][0]
	m = re.search(r"/s_p/([A-Za-z0-9_-]+)", url)
	if m:
		return m.group(1)
	if re.match(r"^(PL|OLAK5uy_|UU|LL|FL|RD|RDCLAK5uy_)[A-Za-z0-9_-]+$", url):
		return url
	return None

def _extract_json_after(text, patterns):
	decoder = json.JSONDecoder()
	for pat in patterns:
		for m in re.finditer(pat, text):
			idx = m.end()
			while idx < len(text) and text[idx].isspace():
				idx += 1
			if idx < len(text) and text[idx] == "{":
				try:
					obj, _ = decoder.raw_decode(text, idx)
					return obj
				except json.JSONDecodeError:
					continue
	return None

def _extract_videos_and_token(data):
	video_ids = []
	continuation = None

	def collect_items(items):
		nonlocal continuation
		for item in items:
			if "lockupViewModel" in item:
				lv = item["lockupViewModel"]
				if lv.get("contentType") in (None, "LOCKUP_CONTENT_TYPE_VIDEO"):
					vid = lv.get("contentId")
					if not vid:
						try:
							vid = lv["rendererContext"]["commandContext"]["onTap"]["innertubeCommand"]["watchEndpoint"]["videoId"]
						except (KeyError, TypeError):
							pass
					if vid:
						video_ids.append(vid)
			elif "playlistVideoRenderer" in item:
				vid = item["playlistVideoRenderer"].get("videoId")
				if vid:
					video_ids.append(vid)
			elif "continuationItemRenderer" in item:
				try:
					continuation = item["continuationItemRenderer"]["continuationEndpoint"]["continuationCommand"]["token"]
				except (KeyError, TypeError):
					pass
			elif "continuationItemViewModel" in item:
				try:
					continuation = item["continuationItemViewModel"]["continuationCommand"]["innertubeCommand"]["continuationCommand"]["token"]
				except (KeyError, TypeError):
					pass

	try:
		tabs = data["contents"]["twoColumnBrowseResultsRenderer"]["tabs"]
		sec_contents = tabs[0]["tabRenderer"]["content"]["sectionListRenderer"]["contents"]
		for sec in sec_contents:
			if "itemSectionRenderer" in sec:
				sub = sec["itemSectionRenderer"].get("contents", [])
				if sub and "playlistVideoListRenderer" in sub[0]:
					collect_items(sub[0]["playlistVideoListRenderer"].get("contents", []))
				else:
					collect_items(sub)
	except (KeyError, IndexError, TypeError):
		pass

	if "onResponseReceivedActions" in data:
		for action in data["onResponseReceivedActions"]:
			items = action.get("appendContinuationItemsAction", {}).get("continuationItems", [])
			collect_items(items)

	return video_ids, continuation

def fetch_youtube_playlist(playlist_id):
	req = urllib.request.Request(f"https://www.youtube.com/playlist?list={playlist_id}", headers=YT_HEADERS)
	html = urllib.request.urlopen(req, timeout=15).read().decode("utf-8", "ignore")

	initial_data = _extract_json_after(html, [
		r"var\s+ytInitialData\s*=\s*",
		r"window\[['\"]ytInitialData['\"]\]\s*=\s*",
		r"ytInitialData\s*=\s*",
	])
	ytcfg = _extract_json_after(html, [r"ytcfg\.set\("]) or {}
	if not initial_data:
		raise ValueError("Could not extract ytInitialData")

	sidebar_items = initial_data.get("sidebar", {}).get("playlistSidebarRenderer", {}).get("items", [])
	primary = sidebar_items[0].get("playlistSidebarPrimaryInfoRenderer", {}) if sidebar_items else {}

	playlist_title = None
	try:
		playlist_title = primary["title"]["runs"][0]["text"]
	except (KeyError, IndexError, TypeError):
		pass
	if not playlist_title:
		playlist_title = (
			initial_data.get("metadata", {}).get("playlistMetadataRenderer", {}).get("title")
			or initial_data.get("header", {}).get("playlistHeaderRenderer", {}).get("title", {}).get("simpleText")
			or playlist_id
		)

	video_id_list = []
	seen = set()
	vids, token = _extract_videos_and_token(initial_data)
	for vid in vids:
		if vid not in seen:
			seen.add(vid)
			video_id_list.append(vid)

	api_key = ytcfg.get("INNERTUBE_API_KEY")
	context = ytcfg.get("INNERTUBE_CONTEXT")
	pages = 0
	while token and api_key and context and pages < 30:
		pages += 1
		post_url = f"https://www.youtube.com/youtubei/v1/browse?key={api_key}"
		payload = json.dumps({"context": context, "continuation": token}).encode("utf-8")
		post_req = urllib.request.Request(
			post_url,
			data=payload,
			headers={**YT_HEADERS, "Content-Type": "application/json"},
			method="POST",
		)
		resp = json.loads(urllib.request.urlopen(post_req, timeout=15).read().decode("utf-8"))
		vids, token = _extract_videos_and_token(resp)
		if not vids:
			break
		for vid in vids:
			if vid not in seen:
				seen.add(vid)
				video_id_list.append(vid)

	if not video_id_list:
		raise ValueError("No videos found in playlist")

	icon_url = ""
	thumb_data = primary.get("thumbnailRenderer", {})
	if "playlistCustomThumbnailRenderer" in thumb_data:
		icon_url = thumb_data["playlistCustomThumbnailRenderer"]["thumbnail"]["thumbnails"][-1]["url"]
	elif "playlistVideoThumbnailRenderer" in thumb_data:
		icon_url = thumb_data["playlistVideoThumbnailRenderer"]["thumbnail"]["thumbnails"][-1]["url"]
	else:
		icon_url = f"https://i.ytimg.com/vi/{video_id_list[0]}/mqdefault.jpg"

	return {
		"title": playlist_title,
		"icon": icon_url,
		"list": video_id_list,
	}



# playlist data
def GetListPacket(play_id, current_list, pin, update_only = True, playlist_id = None, playlist_name = None):
	return json.dumps({
		"type": "list",
		"id": play_id,
		"playlist_id": playlist_id,
		"playlist_name": playlist_name,
		"playlist": current_list,
		"pin": pin,
		"update_only": update_only
	})
# available playlists summary
def GetPlaylistsPacket(playlists, current_playlist_id):
	return json.dumps({
		"type": "playlists",
		"current_id": current_playlist_id,
		"list": [
			{
				"id": pl["id"],
				"name": pl["name"],
				"count": len(pl["playlist"])
			}
			for pl in playlists.values()
		]
	})
# preview content for a specific playlist
def GetPlaylistPreviewPacket(playlist_obj):
	if playlist_obj is None:
		return json.dumps({
			"type": "playlist_preview",
			"id": "",
			"name": "",
			"playlist": [],
			"has_pin": False
		})
	return json.dumps({
		"type": "playlist_preview",
		"id": playlist_obj["id"],
		"name": playlist_obj["name"],
		"playlist": playlist_obj["playlist"],
		"has_pin": playlist_obj.get("has_pin", False)
	})
# add videos to playlist at specific pos
def GetAddPacket(play_id, pos, add_list, update_only = True):
	return json.dumps({
		"type": "add",
		"id": play_id,
		"at": pos,
		"list": add_list,
		"update_only": update_only
	})
# remove video at specific pos in playlist
def GetRemovePacket(play_id, pos, update_only = True):
	return json.dumps({
		"type": "remove",
		"id": play_id,
		"at": pos,
		"update_only": update_only
	})
# move a video from `from_id` to `to_id` in playlist
def GetMovePacket(play_id, from_id, to_id, update_only):
	return json.dumps({
		"type": "move",
		"id": play_id,
		"from": from_id,
		"to": to_id,
		"update_only": update_only
	})
# pin the video at `pin_id` to bottom, `pin_id < 0` means removing the pin
def GetPinPacket(play_id, pin_id):
	return json.dumps({
		"type": "pin",
		"id": play_id,
		"pin": pin_id
	})
# load video but not play yet
def GetLoadPacket(play_id):
	return json.dumps({
		"type": "load",
		"id": play_id
	})
# play video at specified time
def GetPlayPacket(play_id, now, rate, paused):
	return json.dumps({
		"type": "play",
		"id": play_id,
		"time": now,
		"rate": rate,
		"paused": paused
	})
# playlist data request by user
def GetPlaylistPacket(playlist_data):
	if playlist_data == None:
		return json.dumps({ "type": "search", "list": [] })
	else:
		return json.dumps({
			"type": "search",
			"title": playlist_data["title"],
			"icon": playlist_data["icon"],
			"list": playlist_data["list"],
		})
# playmode request by user
def GetPlayModePacket(mode, loop):
	return json.dumps({
		"type": "playmode",
		"mode": mode,
		"self_loop": loop
	})
# user list
def GetUserListPacket(userlist):
	return json.dumps({
		"type": "userlist",
		"list": userlist
	})
# video invalid by specific user
def GetInvalidPacket(play_id, by):
	return json.dumps({
		"type": "invalid",
		"id": play_id,
		"by": by
	})
# notify user the id of himself
def GetUserIDPacket(id):
	return json.dumps({
		"type": "uid",
		"id": id
	})



def generate_playlist_id(playlists):
	while True:
		pid = uuid.uuid4().hex[:8]
		if pid not in playlists:
			return pid

def normalize_play_state(state):
	if "playlists" not in state or not isinstance(state["playlists"], dict) or len(state["playlists"]) == 0:
		old_playlist = state.pop("playlist", [])
		old_has_pin = state.pop("has_pin", False)
		default_id = generate_playlist_id({})
		state["playlists"] = {
			default_id: {
				"id": default_id,
				"name": "Default",
				"playlist": old_playlist,
				"has_pin": old_has_pin
			}
		}
		state["current_playlist_id"] = default_id
	else:
		# ensure each playlist entry has required fields
		for pid, pl in list(state["playlists"].items()):
			pl.setdefault("id", pid)
			pl.setdefault("name", f"Playlist {pid}")
			pl.setdefault("playlist", [])
			pl.setdefault("has_pin", False)
		state.pop("playlist", None)
		state.pop("has_pin", None)

	if state.get("current_playlist_id") not in state["playlists"]:
		state["current_playlist_id"] = next(iter(state["playlists"]))

	active_pl = state["playlists"][state["current_playlist_id"]]
	if state.get("current_id", -1) >= len(active_pl["playlist"]):
		state["current_id"] = -1
		state["start_time"] = 0
		state["pause_time"] = 0

	# drop invalid empty cached playlist entries from older pytube bugs
	cache = state.get("playlist_info_cache")
	if isinstance(cache, dict):
		state["playlist_info_cache"] = {k: v for k, v in cache.items() if isinstance(v, dict) and v.get("list")}
	return state

def get_active_playlist():
	return play_state["playlists"][play_state["current_playlist_id"]]

def save_state():
	with open("history.json", "w", encoding="utf8") as f:
		f.write(json.dumps(play_state))

# load last server state
if os.path.isfile("history.json"):
	with open("history.json", "r", encoding="utf8") as f:
		play_state = normalize_play_state(json.loads(f.read()))
else:
	default_pid = generate_playlist_id({})
	play_state = {
		"current_id": -1,
		"start_time": 0,
		"pause_time": 0,
		"playback_rate": 1,
		"self_loop": False,
		"current_playlist_id": default_pid,
		"playlists": {
			default_pid: {
				"id": default_pid,
				"name": "Default",
				"playlist": [
					{"vid": "3cJzGD9xkzg", "user": "server", "invalid": ""},
					{"vid": "lAM3diipp7Y", "user": "server", "invalid": ""}
				],
				"has_pin": False
			}
		},
		"playlist_info_cache": {},
		"playmode": PLAYMODE["DEFAULT"]
	}
	
# load config
config = dict()
if os.path.isfile("config.json"):
	with open("config.json", "r", encoding="utf8") as f:
		config = json.loads(f.read())



def OnExit():
	save_state()
		
if os.name == "nt":  # is windows
	try:
		import win32api
	except:
		os.system("pip3 install pywin32")
		import win32api
	import win32con
	
	def handler(ctrlType):
		OnExit()
		if ctrlType == win32con.CTRL_C_EVENT:
			exit()
		return True
	win32api.SetConsoleCtrlHandler(handler, True)
elif os.name == "posix":  # is linux
	import signal
	def handler(*args):
		OnExit()
		exit()
	signal.signal(signal.SIGTERM, handler)
	signal.signal(signal.SIGINT, handler)



user_idx = 0
USERS = dict()

async def broadcast(packet):
	if len(USERS) > 0:
		await asyncio.wait([asyncio.create_task(user.send(packet)) for user in USERS])

async def process_new(websocket):
	await process(websocket, None)

async def process(websocket, path):
	global user_idx
	
	def MovePlaylist(active_pl, from_id, to_id):
		pl = active_pl["playlist"]
		targetVideo = pl[from_id]
		if from_id < to_id:
			for i in range(from_id, to_id):
				pl[i] = pl[i + 1]
				
			if play_state["current_id"] == from_id:
				play_state["current_id"] = to_id
			elif play_state["current_id"] <= to_id and play_state["current_id"] > from_id:
				play_state["current_id"] -= 1
		else:
			for i in range(from_id, to_id, -1):
				pl[i] = pl[i - 1]
				
			if play_state["current_id"] == from_id:
				play_state["current_id"] = to_id
			elif play_state["current_id"] >= to_id and play_state["current_id"] < from_id:
				play_state["current_id"] += 1
		pl[to_id] = targetVideo
	
	
	
	try:
		USERS[websocket] = {"name": "Anonymous", "id": -1}
		
		active_pl = get_active_playlist()
		await websocket.send(GetListPacket(play_state["current_id"], active_pl["playlist"], active_pl["has_pin"], False, active_pl["id"], active_pl["name"]))
		await websocket.send(GetPlayModePacket(play_state["playmode"], play_state["self_loop"]))
		async for message in websocket:
			data = json.loads(message)
			print("[{0}] {1}".format(USERS[websocket]["id"], data))
			protocol = data["type"]
			active_pl = get_active_playlist()
			if protocol == "load":
				if data["id"] >= 0 and data["id"] < len(active_pl["playlist"]):
					play_state["current_id"] = data["id"]
					play_state["start_time"] = 0
					play_state["pause_time"] = 0
					play_state["self_loop"] = False  # client will automatically remove loop state after loading a new video
					# broadcast load video
					await broadcast(GetLoadPacket(play_state["current_id"]))
			elif protocol == "ready":
				if data["id"] == play_state["current_id"]:
					if play_state["start_time"] == 0:
						play_state["start_time"] = time.time()
						
					if play_state["pause_time"] > 0:
						await websocket.send(GetPlayPacket(play_state["current_id"], (play_state["pause_time"] - play_state["start_time"]) * play_state["playback_rate"], play_state["playback_rate"], True))
					else:
						await websocket.send(GetPlayPacket(play_state["current_id"], (time.time() - play_state["start_time"]) * play_state["playback_rate"], play_state["playback_rate"], False))
			elif protocol == "pause":
				if data["id"] == play_state["current_id"]:
					if play_state["pause_time"] == 0:
						play_state["pause_time"] = time.time()
						# broadcast pause
						await broadcast(GetPlayPacket(play_state["current_id"], (play_state["pause_time"] - play_state["start_time"]) * play_state["playback_rate"], play_state["playback_rate"], True))
			elif protocol == "play":
				if data["id"] == play_state["current_id"]:
					if "invalid" in active_pl["playlist"][play_state["current_id"]]:
						active_pl["playlist"][play_state["current_id"]]["invalid"] = ""
						# broadcast video invalid state
						await broadcast(GetInvalidPacket(play_state["current_id"], ""))
						
					client_played_time = data["time"]
					current_time = time.time()
					if play_state["pause_time"] > 0 or abs((client_played_time / play_state["playback_rate"]) - (current_time - play_state["start_time"])) > 1:  # 1 second diff tolerant
						play_state["pause_time"] = 0  # force start playing
						play_state["start_time"] = current_time - client_played_time / play_state["playback_rate"]
						# broadcast seek to time
						await broadcast(GetPlayPacket(play_state["current_id"], client_played_time, play_state["playback_rate"], False))
			elif protocol == "end":
				if data["id"] == play_state["current_id"]:
					if "error" in data:
						invalid_by_user = USERS[websocket]["name"]
						active_pl["playlist"][play_state["current_id"]]["invalid"] = invalid_by_user
						# broadcast video invalid state
						await broadcast(GetInvalidPacket(play_state["current_id"], invalid_by_user))
						
					play_state["start_time"] = 0
					play_state["pause_time"] = 0
					if play_state["self_loop"]:
						# broadcast seek to start
						await broadcast(GetPlayPacket(play_state["current_id"], 0, play_state["playback_rate"], False))
					else:
						if play_state["playmode"] == PLAYMODE["RANDOM"]:
							rand_range = (len(active_pl["playlist"]) - 1) if active_pl["has_pin"] else len(active_pl["playlist"])
							if rand_range <= 1:
								play_state["current_id"] = -1  # no available random videos, stop playing
							else:
								temp_list = list(range(rand_range))
								temp_list[play_state["current_id"]], temp_list[-1] = temp_list[-1], temp_list[play_state["current_id"]]
								play_state["current_id"] = temp_list[random.randint(0, len(temp_list) - 2)]  # random except the last element (play_state["current_id"])
						else:
							play_state["current_id"] += 1
							if play_state["current_id"] >= len(active_pl["playlist"]):
								if play_state["playmode"] == PLAYMODE["DEFAULT"]:
									play_state["current_id"] = -1  # stop playing
								elif play_state["playmode"] == PLAYMODE["LOOP"]:
									play_state["current_id"] = 0
						
						# delay a little bit and broadcast the next video load msg
						active_pl_id_before_sleep = play_state["current_playlist_id"]
						await asyncio.sleep(2)
						if play_state["current_playlist_id"] == active_pl_id_before_sleep:
							await broadcast(GetLoadPacket(play_state["current_id"]))
						
			elif protocol == "add":
				wasPlaylistEmpty = len(active_pl["playlist"]) == 0
				user_name = USERS[websocket]["name"]
				if data["mode"] == 2:  # interrupt
					insert_pos = max(play_state["current_id"], 0)
					play_state["start_time"] = 0
					play_state["pause_time"] = 0
					play_state["self_loop"] = False  # client will automatically remove loop state after loading a new video
				elif data["mode"] == 1:  # insert next
					insert_pos = play_state["current_id"] + 1  # add to head while not playing
				else:  # add to tail
					if active_pl["has_pin"]:
						if play_state["current_id"] == len(active_pl["playlist"]) - 1:
							play_state["current_id"] += len(data["vid"])
						insert_pos = len(active_pl["playlist"]) - 1
					else:
						insert_pos = len(active_pl["playlist"])
					
				insert_list = [{"vid": vid, "user": user_name, "invalid": ""} for vid in data["vid"]]
				active_pl["playlist"][insert_pos:insert_pos] = insert_list
					
				# broadcast added videos
				if wasPlaylistEmpty or data["mode"] == 2:
					play_state["current_id"] = max(play_state["current_id"], 0)
					await broadcast(GetAddPacket(play_state["current_id"], insert_pos, insert_list, False))
				else:
					await broadcast(GetAddPacket(play_state["current_id"], insert_pos, insert_list))
				await broadcast(GetPlaylistsPacket(play_state["playlists"], play_state["current_playlist_id"]))
			elif protocol == "remove":
				target_id = data["id"]
				if target_id >= 0 and target_id < len(active_pl["playlist"]):
					if target_id == len(active_pl["playlist"]) - 1:
						active_pl["has_pin"] = False
						
					del active_pl["playlist"][target_id]
					if target_id == play_state["current_id"]:
						# load next video
						play_state["start_time"] = 0
						play_state["pause_time"] = 0
						play_state["self_loop"] = False  # client will automatically remove loop state after loading a new video
						if play_state["current_id"] >= len(active_pl["playlist"]):
							play_state["current_id"] = -1
						# broadcast new playlist and force load new video
						await broadcast(GetRemovePacket(play_state["current_id"], target_id, False))
					else:
						if target_id < play_state["current_id"]:
							play_state["current_id"] -= 1
						# broadcast new playlist
						await broadcast(GetRemovePacket(play_state["current_id"], target_id))
					await broadcast(GetPlaylistsPacket(play_state["playlists"], play_state["current_playlist_id"]))
			elif protocol == "move":
				from_id = data["from"]
				to_id = data["to"]
				if not active_pl["has_pin"] or (from_id < len(active_pl["playlist"]) - 1 and to_id < len(active_pl["playlist"]) - 1):
					if from_id >= 0 and from_id < len(active_pl["playlist"]) and to_id >= 0 and to_id < len(active_pl["playlist"]):
						need_update = False
						if from_id != to_id:
							MovePlaylist(active_pl, from_id, to_id)
							need_update = True
							
						no_reload = True
						if "interrupt" in data:
							play_state["current_id"] = to_id
							play_state["start_time"] = 0
							play_state["pause_time"] = 0
							play_state["self_loop"] = False  # client will automatically remove loop state after loading a new video
							no_reload = False
							need_update = True
							
						if need_update:
							# broadcast new playlist
							await broadcast(GetMovePacket(play_state["current_id"], from_id, to_id, no_reload))
			elif protocol == "clear":
				active_pl["playlist"].clear()
				play_state["start_time"] = 0
				play_state["pause_time"] = 0
				play_state["current_id"] = -1
				play_state["self_loop"] = False  # client will automatically remove loop state after loading a new video
				active_pl["has_pin"] = False
				# broadcast new playlist and force load new video
				await broadcast(GetListPacket(play_state["current_id"], active_pl["playlist"], active_pl["has_pin"], False, active_pl["id"], active_pl["name"]))
				await broadcast(GetPlaylistsPacket(play_state["playlists"], play_state["current_playlist_id"]))
			elif protocol == "pin":
				pin_id = data["id"]
				if pin_id >= 0:
					if not active_pl["has_pin"] or pin_id != len(active_pl["playlist"]) - 1:
						active_pl["has_pin"] = True
						MovePlaylist(active_pl, pin_id, len(active_pl["playlist"]) - 1)
				elif active_pl["has_pin"]:
					active_pl["has_pin"] = False
					
				# broadcast new playlist
				await broadcast(GetPinPacket(play_state["current_id"], pin_id))
			
			elif protocol == "get_playlists":
				await websocket.send(GetPlaylistsPacket(play_state["playlists"], play_state["current_playlist_id"]))
			elif protocol == "preview_playlist":
				target_pid = data.get("id", "")
				await websocket.send(GetPlaylistPreviewPacket(play_state["playlists"].get(target_pid)))
			elif protocol == "create_playlist":
				name = str(data.get("name", "")).strip()
				if name:
					new_pid = generate_playlist_id(play_state["playlists"])
					play_state["playlists"][new_pid] = {
						"id": new_pid,
						"name": name,
						"playlist": [],
						"has_pin": False
					}
					save_state()
					await broadcast(GetPlaylistsPacket(play_state["playlists"], play_state["current_playlist_id"]))
			elif protocol == "duplicate_playlist":
				source_pid = data.get("id", "")
				if source_pid in play_state["playlists"]:
					source_pl = play_state["playlists"][source_pid]
					new_pid = generate_playlist_id(play_state["playlists"])
					new_videos = [
						{"vid": v["vid"], "user": v["user"], "invalid": v.get("invalid", "")}
						for v in source_pl["playlist"]
					]
					play_state["playlists"][new_pid] = {
						"id": new_pid,
						"name": f"Copy - {source_pl['name']}",
						"playlist": new_videos,
						"has_pin": source_pl.get("has_pin", False)
					}
					save_state()
					await broadcast(GetPlaylistsPacket(play_state["playlists"], play_state["current_playlist_id"]))
			elif protocol == "rename_playlist":
				target_pid = data.get("id", "")
				new_name = str(data.get("name", "")).strip()
				if target_pid in play_state["playlists"] and new_name:
					play_state["playlists"][target_pid]["name"] = new_name
					save_state()
					await broadcast(GetPlaylistsPacket(play_state["playlists"], play_state["current_playlist_id"]))
			elif protocol == "delete_playlist":
				target_pid = data.get("id", "")
				if target_pid in play_state["playlists"] and len(play_state["playlists"]) > 1:
					was_active = (target_pid == play_state["current_playlist_id"])
					del play_state["playlists"][target_pid]
					if was_active:
						next_pid = next(iter(play_state["playlists"]))
						play_state["current_playlist_id"] = next_pid
						next_pl = get_active_playlist()
						play_state["current_id"] = 0 if len(next_pl["playlist"]) > 0 else -1
						play_state["start_time"] = 0
						play_state["pause_time"] = 0
						play_state["self_loop"] = False
						await broadcast(GetListPacket(play_state["current_id"], next_pl["playlist"], next_pl["has_pin"], False, next_pl["id"], next_pl["name"]))
						await broadcast(GetPlayModePacket(play_state["playmode"], play_state["self_loop"]))
					save_state()
					await broadcast(GetPlaylistsPacket(play_state["playlists"], play_state["current_playlist_id"]))
			elif protocol == "switch_playlist":
				target_pid = data.get("id", "")
				if target_pid in play_state["playlists"] and target_pid != play_state["current_playlist_id"]:
					play_state["current_playlist_id"] = target_pid
					next_pl = get_active_playlist()
					play_state["current_id"] = 0 if len(next_pl["playlist"]) > 0 else -1
					play_state["start_time"] = 0
					play_state["pause_time"] = 0
					play_state["self_loop"] = False
					save_state()
					await broadcast(GetListPacket(play_state["current_id"], next_pl["playlist"], next_pl["has_pin"], False, next_pl["id"], next_pl["name"]))
					await broadcast(GetPlayModePacket(play_state["playmode"], play_state["self_loop"]))
					await broadcast(GetPlaylistsPacket(play_state["playlists"], play_state["current_playlist_id"]))
			
			elif protocol == "search":
				try:
					playlist_id = extract_playlist_id(data.get("url", ""))
					if not playlist_id:
						raise ValueError("Invalid playlist URL")

					cached = play_state["playlist_info_cache"].get(playlist_id)
					if not cached or not cached.get("list"):
						loop = asyncio.get_running_loop()
						play_state["playlist_info_cache"][playlist_id] = await loop.run_in_executor(None, fetch_youtube_playlist, playlist_id)

					await websocket.send(GetPlaylistPacket(play_state["playlist_info_cache"][playlist_id]))
				except Exception as err:
					print(f"[search] error: {err}")
					await websocket.send(GetPlaylistPacket(None))
					
			elif protocol == "playmode":
				if data["mode"] != play_state["playmode"]:
					play_state["playmode"] = data["mode"]
					# broadcast new play_state["playmode"]
					await broadcast(GetPlayModePacket(play_state["playmode"], play_state["self_loop"]))
			elif protocol == "rate":
				if abs(data["rate"] - play_state["playback_rate"]) > 0.01:
					# always make [(current_time - play_state["start_time"]) * play_state["playback_rate"]] == video play time
					if play_state["pause_time"] > 0:
						video_time = (play_state["pause_time"] - play_state["start_time"]) * play_state["playback_rate"]
						play_state["start_time"] = play_state["pause_time"] - video_time / play_state["playback_rate"]
					else:
						current_time = time.time()
						video_time = (current_time - play_state["start_time"]) * play_state["playback_rate"]
						play_state["playback_rate"] = data["rate"]
						play_state["start_time"] = current_time - video_time / play_state["playback_rate"]
						
					# broadcast new playback rate using play packet
					await broadcast(GetPlayPacket(play_state["current_id"], video_time, play_state["playback_rate"], play_state["pause_time"] > 0))
			elif protocol == "loop":
				if data["state"] != play_state["self_loop"]:
					play_state["self_loop"] = data["state"]
					# broadcast new loop state using play_state["playmode"] packet
					await broadcast(GetPlayModePacket(play_state["playmode"], play_state["self_loop"]))
					
			elif protocol == "name":
				USERS[websocket]["name"] = data["name"]
				if USERS[websocket]["id"] < 0:
					if len(USERS) == 1:
						if "on_first_login" in config:
							os.system(config["on_first_login"].replace("%USER%", USERS[websocket]["name"]))
					if "on_login" in config:
						os.system(config["on_login"].replace("%USER%", USERS[websocket]["name"]))
						
					USERS[websocket]["id"] = user_idx
					user_idx += 1
					if user_idx > 999:
						user_idx = 0
						
					await websocket.send(GetUserIDPacket(USERS[websocket]["id"]))
						
				# broadcast to all users
				await broadcast(GetUserListPacket(list(USERS.values())))
				
	except Exception as error:
		print("[{0}] error: {1}".format(USERS[websocket]["id"], error))
		
	if USERS[websocket]["id"] >= 0:
		print("[{0}] User {1} leaved".format(USERS[websocket]["id"], USERS[websocket]["name"]))
		
		if "on_logout" in config:
			os.system(config["on_logout"].replace("%USER%", USERS[websocket]["name"]))
		if len(USERS) == 1:
			if "on_last_logout" in config:
				os.system(config["on_last_logout"].replace("%USER%", USERS[websocket]["name"]))
		
	del USERS[websocket]
	if len(USERS) > 0:
		await broadcast(GetUserListPacket(list(USERS.values())))



SETTINGS = dict()
# load settings
with open("settings.txt", "r") as f:
	settings = f.read().split("\n")
	for setting in settings:
		sep = setting.find("=")
		SETTINGS[setting[:sep].rstrip()] = setting[(sep + 1):].lstrip().rstrip()

IP = SETTINGS.get("IP", "127.0.0.1")
PORT = int(SETTINGS.get("PORT", 5555))
CERT_CHAIN = SETTINGS.get("CERT_CHAIN", "localhost.pem")
CERT_PRIVKEY = SETTINGS.get("CERT_PRIVKEY")

ssl_context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
if CERT_PRIVKEY:
	ssl_context.load_cert_chain(CERT_CHAIN, CERT_PRIVKEY)
else:
	ssl_context.load_cert_chain(CERT_CHAIN)

async def main():
	if sys.version_info.minor >= 13:
		server = websockets.serve(process_new, IP, PORT, ssl=ssl_context)
	else:
		server = websockets.serve(process, IP, PORT, ssl=ssl_context)
	
	async with server:
		await asyncio.Future()  # run forever

if __name__ == "__main__":
	os.system("cls")
	print(f"Server started at {IP}:{PORT}")
	asyncio.run(main())