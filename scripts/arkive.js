document.addEventListener("DOMContentLoaded", async () => {
  try {
    const [playerResponse, releasesResponse] = await Promise.all([
      fetch("/playa.html"),
      fetch("/arkive.json")
    ]);

    if (!playerResponse.ok) {
      throw new Error(`Player markup request failed: ${playerResponse.status}`);
    }
    if (!releasesResponse.ok) {
      throw new Error(`Release data request failed: ${releasesResponse.status}`);
    }

    const [playerHtml, releases] = await Promise.all([
      playerResponse.text(),
      releasesResponse.json()
    ]);

    const playerContainer = document.getElementById("playa");
    if (!playerContainer) {
      throw new Error('Player container "playa" was not found');
    }
    playerContainer.innerHTML = playerHtml;

    const release = releases.find(item => item.id === pageId);
    if (!release || !Array.isArray(release.tracks) || release.tracks.length === 0) {
      throw new Error(`No tracks found for release "${pageId}"`);
    }

    document.title = release.title;
    const coverUrl = release.cover;
    const songs = release.tracks.map(track => ({
      name: track.name,
      file: track.file,
      artist: track.artist
    }));
    window.songs = songs;

    document.body.insertAdjacentHTML("beforeend", `
      <div style="--color1:${release.txt};--color2:${release.window};font-family:${release.font}">
        <a>${release.title}</a><br>
        <img id="pageArtwork" src="${coverUrl}"><br>
        <section id="track-list"></section><br>
      </div>
    `);

    const audio = new Audio();
    audio.preload = "metadata";
    let currentIndex = 0;
    const $ = id => document.getElementById(id);
    const playPauseBtn = $("play-pause");
    const prevBtn = $("prev");
    const nextBtn = $("next");
    const timeDisplay = $("time-display");
    const progressBar = $("progress");
    const scrubBar = $("scrub-bar");
    const trackList = $("track-list");

    function setPlayButton(isPlaying) {
      if (playPauseBtn) playPauseBtn.textContent = isPlaying ? "⏸︎" : "▶";
    }

    function updatePlaybackState(state) {
      if ("mediaSession" in navigator) {
        try {
          navigator.mediaSession.playbackState = state;
        } catch (_) {
          // Some browsers expose Media Session without supporting playbackState.
        }
      }
    }

    function setSong(index, andPlay = true) {
      currentIndex = ((index % songs.length) + songs.length) % songs.length;
      audio.src = songs[currentIndex].file;
      audio.load();
      renderTrackList();
      updateTimeDisplay();
      syncMediaSession();
      if (andPlay) play();
    }
    window.setSong = setSong;

    function previousTrack() {
      setSong(currentIndex - 1);
    }

    function nextTrack() {
      setSong(currentIndex + 1);
    }

    async function play() {
      try {
        await audio.play();
        setPlayButton(true);
        updatePlaybackState("playing");
        syncMediaSession();
      } catch (error) {
        // Playback may require a user gesture or fail to load on mobile.
        setPlayButton(false);
        updatePlaybackState("paused");
        console.warn("Audio playback could not start:", error);
      }
    }

    function pause() {
      audio.pause();
      setPlayButton(false);
      updatePlaybackState("paused");
    }

    function formatTime(seconds) {
      if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
      const minutes = Math.floor(seconds / 60);
      const remainder = Math.floor(seconds % 60);
      return `${minutes}:${remainder < 10 ? "0" : ""}${remainder}`;
    }

    function updateTimeDisplay() {
      const currentTime = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      const duration = Number.isFinite(audio.duration) ? audio.duration : NaN;
      if (timeDisplay) {
        timeDisplay.textContent = `${formatTime(currentTime)} / ${formatTime(duration)}`;
      }
      if (progressBar) {
        const percentage = Number.isFinite(duration) && duration > 0
          ? Math.min(100, Math.max(0, (currentTime / duration) * 100))
          : 0;
        progressBar.style.width = `${percentage}%`;
      }

      if ("mediaSession" in navigator && Number.isFinite(duration) && duration > 0) {
        try {
          navigator.mediaSession.setPositionState({
            duration,
            playbackRate: audio.playbackRate,
            position: Math.min(currentTime, duration)
          });
        } catch (_) {
          // Position state is optional and not supported by every browser.
        }
      }
    }

    function renderTrackList() {
      if (!trackList) return;
      trackList.innerHTML = songs.map((song, index) => {
        const number = String(index + 1).padStart(2, "0");
        const active = index === currentIndex;
        return `<div class="${active ? "active" : ""}" onclick="setSong(${index})">
          <strong>${number}</strong> ${active ? `<strong>${song.name}</strong>` : song.name}
        </div>`;
      }).join("");
    }

    function syncMediaSession() {
      if (!("mediaSession" in navigator)) return;

      const mediaSession = navigator.mediaSession;
      // Register transport actions independently of MediaMetadata support. Some
      // mobile browsers expose mediaSession but not the MediaMetadata constructor.
      const handlers = {
        play,
        pause,
        previoustrack: previousTrack,
        nexttrack: nextTrack,
        seekbackward: details => {
          audio.currentTime = Math.max(0, audio.currentTime - (details.seekOffset || 10));
        },
        seekforward: details => {
          const duration = audio.duration;
          const nextTime = audio.currentTime + (details.seekOffset || 10);
          audio.currentTime = Number.isFinite(duration) ? Math.min(duration, nextTime) : nextTime;
        },
        seekto: details => {
          if (Number.isFinite(details.seekTime)) audio.currentTime = details.seekTime;
        }
      };
      for (const [action, handler] of Object.entries(handlers)) {
        try {
          mediaSession.setActionHandler(action, handler);
        } catch (_) {
          // Ignore actions unsupported by the current browser.
        }
      }

      if (typeof MediaMetadata !== "undefined") {
        try {
          mediaSession.metadata = new MediaMetadata({
            title: songs[currentIndex].name,
            artist: songs[currentIndex].artist,
            album: document.title,
            artwork: coverUrl ? [{ src: coverUrl, sizes: "512x512", type: "image/jpeg" }] : []
          });
        } catch (error) {
          console.warn("Media Session metadata setup failed:", error);
        }
      }
    }

    if (playPauseBtn) {
      playPauseBtn.addEventListener("click", () => audio.paused ? play() : pause());
    }
    if (prevBtn) prevBtn.addEventListener("click", previousTrack);
    if (nextBtn) nextBtn.addEventListener("click", nextTrack);
    if (scrubBar) {
      scrubBar.addEventListener("click", event => {
        const duration = audio.duration;
        const bounds = scrubBar.getBoundingClientRect();
        if (!Number.isFinite(duration) || duration <= 0 || bounds.width <= 0) return;
        const fraction = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
        audio.currentTime = fraction * duration;
      });
    }

    audio.addEventListener("timeupdate", updateTimeDisplay);
    audio.addEventListener("loadedmetadata", updateTimeDisplay);
    audio.addEventListener("durationchange", updateTimeDisplay);
    audio.addEventListener("seeked", updateTimeDisplay);
    audio.addEventListener("play", () => {
      setPlayButton(true);
      updatePlaybackState("playing");
      syncMediaSession();
    });
    audio.addEventListener("pause", () => {
      setPlayButton(false);
      updatePlaybackState("paused");
    });
    audio.addEventListener("ended", nextTrack);
    audio.addEventListener("error", () => {
      setPlayButton(false);
      updatePlaybackState("paused");
      updateTimeDisplay();
    });

    // Register the media controls before playback starts so mobile browsers can
    // expose previous/next actions in their system media player.
    syncMediaSession();
    setSong(0, false);
  } catch (error) {
    console.error("Arkive player load failed:", error);
  }
});
