import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase-config.js';
import { log } from './logger.js';

const RTC_CONFIG = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

export class CallManager {
  constructor({
    onIncomingCall,
    onCallStateChange,
    onLocalStream,
    onRemoteStream,
    onCallEnded,
  }) {
    this.onIncomingCall = onIncomingCall;
    this.onCallStateChange = onCallStateChange;
    this.onLocalStream = onLocalStream;
    this.onRemoteStream = onRemoteStream;
    this.onCallEnded = onCallEnded;

    this.pc = null;
    this.localStream = null;
    this.screenStream = null;
    this.remoteStream = null;
    this.controlChannel = null;

    this.activeCallId = null;
    this.activeCallUnsub = null;
    this.incomingUnsub = null;
    this.incomingRingingId = null;

    this.isConnected = false;
    this.signalingDeleted = false;
    this.isMuted = false;
    this.isVideoOff = false;
    this.isScreenSharing = false;

    this.processedCandidates = new Set();
    this.pendingRemoteCandidates = [];
  }

  startListening(currentUser) {
    this.stopListening();

    const q = query(
      collection(db, 'calls'),
      where('calleeUid', '==', currentUser.uid)
    );

    this.incomingUnsub = onSnapshot(
      q,
      (snapshot) => {
        let activeRingingCall = null;
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          if (data.status === 'ringing') {
            activeRingingCall = { id: docSnap.id, ...data };
          }
        });

        if (activeRingingCall && !this.pc && !this.activeCallId) {
          if (this.incomingRingingId !== activeRingingCall.id) {
            this.incomingRingingId = activeRingingCall.id;
            log('WEBRTC', 'Incoming call detected', {
              callId: activeRingingCall.id,
              callerUid: activeRingingCall.callerUid,
              mediaType: activeRingingCall.mediaType,
            });
          }
          this.onIncomingCall?.(activeRingingCall);
        } else if (!activeRingingCall && this.incomingRingingId) {
          this.incomingRingingId = null;
          this.onIncomingCall?.(null);
        }
      },
      (err) => {
        log('ERROR', 'calls listener failed', err);
      }
    );
  }

  stopListening() {
    if (this.incomingUnsub) {
      this.incomingUnsub();
      this.incomingUnsub = null;
    }
    this.incomingRingingId = null;
  }

  async startCall(currentUser, peerUser, mediaType = 'video', callerLabel = '') {
    if (this.pc || this.activeCallId) {
      throw new Error('Zaten devam eden bir arama var.');
    }

    const callId = crypto.randomUUID();
    this.activeCallId = callId;
    this.isConnected = false;
    this.signalingDeleted = false;
    this.processedCandidates.clear();
    this.pendingRemoteCandidates = [];

    const peerLabel =
      peerUser.customName || peerUser.displayName || peerUser.alchatId || peerUser.uid;

    this.onCallStateChange?.({
      state: 'calling',
      peerName: peerLabel,
      mediaType,
    });

    try {
      await this.#acquireLocalMedia(mediaType);
      this.#createPeerConnection(callId, 'caller', mediaType);

      const channel = this.pc.createDataChannel('alchat-control');
      this.#attachControlChannel(channel);

      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);

      const callRef = doc(db, 'calls', callId);
      await setDoc(callRef, {
        callId,
        callerUid: currentUser.uid,
        callerName:
          callerLabel || currentUser.displayName || currentUser.uid.slice(0, 8),
        calleeUid: peerUser.uid,
        calleeName: peerLabel,
        mediaType,
        status: 'ringing',
        offer: { type: offer.type, sdp: offer.sdp },
        answer: null,
        callerCandidates: [],
        calleeCandidates: [],
        createdAt: Date.now(),
      });

      log('FIRESTORE', 'Created signaling doc in calls/', { callId, mediaType });

      this.activeCallUnsub = onSnapshot(callRef, async (docSnap) => {
        if (!docSnap.exists()) {
          if (!this.isConnected && this.activeCallId === callId) {
            this.signalingDeleted = true;
            log('WEBRTC', 'Signaling doc removed before connection; ending call');
            await this.hangUp(false, 'Arama iptal edildi');
          }
          return;
        }

        const data = docSnap.data();
        if (data.status === 'rejected') {
          log('WEBRTC', 'Callee rejected the call', { callId });
          await this.hangUp(false, 'Arama reddedildi');
          return;
        }

        if (data.answer && this.pc && !this.pc.currentRemoteDescription) {
          log('WEBRTC', 'Received SDP Answer; setting remote description');
          await this.pc.setRemoteDescription(new RTCSessionDescription(data.answer));
          await this.#flushPendingCandidates();
          this.onCallStateChange?.({
            state: 'connecting',
            peerName: data.calleeName,
            mediaType,
          });
        }

        await this.#processRemoteCandidates(data.calleeCandidates || []);
      });
    } catch (err) {
      log('ERROR', 'Failed to start call', err);
      await this.hangUp(false, 'Arama başlatılamadı');
      throw err;
    }
  }

  async acceptCall(callData) {
    if (this.pc || this.activeCallId) {
      throw new Error('Zaten devam eden bir arama var.');
    }

    const callId = callData.id || callData.callId;
    this.activeCallId = callId;
    this.incomingRingingId = null;
    this.isConnected = false;
    this.signalingDeleted = false;
    this.processedCandidates.clear();
    this.pendingRemoteCandidates = [];

    this.onIncomingCall?.(null);
    this.onCallStateChange?.({
      state: 'connecting',
      peerName: callData.callerName || callData.callerUid,
      mediaType: callData.mediaType,
    });

    try {
      await this.#acquireLocalMedia(callData.mediaType);
      this.#createPeerConnection(callId, 'callee', callData.mediaType);

      this.pc.ondatachannel = (event) => {
        this.#attachControlChannel(event.channel);
      };

      await this.pc.setRemoteDescription(new RTCSessionDescription(callData.offer));
      await this.#processRemoteCandidates(callData.callerCandidates || []);

      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);

      const callRef = doc(db, 'calls', callId);
      await updateDoc(callRef, {
        answer: { type: answer.type, sdp: answer.sdp },
        status: 'answered',
      });

      log('WEBRTC', 'Sent SDP Answer to calls/', { callId });

      this.activeCallUnsub = onSnapshot(callRef, async (docSnap) => {
        if (!docSnap.exists()) {
          if (!this.isConnected && this.activeCallId === callId) {
            this.signalingDeleted = true;
            log('WEBRTC', 'Signaling doc deleted before connect; ending call');
            await this.hangUp(false, 'Arama sonlandı');
          }
          return;
        }
        const data = docSnap.data();
        await this.#processRemoteCandidates(data.callerCandidates || []);
      });
    } catch (err) {
      log('ERROR', 'Failed to accept call', err);
      await this.hangUp(false, 'Arama yanıtlanamadı');
      throw err;
    }
  }

  async rejectCall(callId) {
    this.incomingRingingId = null;
    this.onIncomingCall?.(null);
    const callRef = doc(db, 'calls', callId);

    try {
      await updateDoc(callRef, { status: 'rejected' });
      log('WEBRTC', 'Rejected incoming call', { callId });
      setTimeout(() => {
        deleteDoc(callRef).catch(() => {});
      }, 300);
    } catch {
      await deleteDoc(callRef).catch(() => {});
    }
  }

  async toggleScreenShare() {
    if (!this.pc) return false;

    if (this.isScreenSharing) {
      await this.#stopScreenShare();
      return false;
    }

    const screen = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: false,
    });
    const screenTrack = screen.getVideoTracks()[0];
    if (!screenTrack) return false;

    this.screenStream = screen;
    this.isScreenSharing = true;

    const videoSender = this.pc
      .getSenders()
      .find((s) => s.track && s.track.kind === 'video');

    if (videoSender) {
      await videoSender.replaceTrack(screenTrack);
    } else {
      this.pc.addTrack(screenTrack, screen);
    }

    this.onLocalStream?.(screen);
    log('WEBRTC', 'Started WebRTC screen sharing');

    screenTrack.onended = () => {
      if (this.isScreenSharing) {
        this.#stopScreenShare().catch(() => {});
      }
    };

    return true;
  }

  async #stopScreenShare() {
    if (this.screenStream) {
      for (const track of this.screenStream.getTracks()) {
        track.stop();
      }
      this.screenStream = null;
    }
    this.isScreenSharing = false;

    const camTrack = this.localStream?.getVideoTracks()?.[0] || null;
    const videoSender = this.pc
      ?.getSenders()
      .find((s) => s.track && s.track.kind === 'video');
    if (videoSender && camTrack) {
      await videoSender.replaceTrack(camTrack).catch(() => {});
    }
    this.onLocalStream?.(this.localStream);
    log('WEBRTC', 'Stopped screen sharing');
  }

  async hangUp(sendRemoteSignal = true, reason = 'Arama sonlandı') {
    const callId = this.activeCallId;
    if (!callId && !this.pc && !this.localStream) return;

    if (sendRemoteSignal && this.controlChannel?.readyState === 'open') {
      try {
        this.controlChannel.send(JSON.stringify({ type: 'hangup' }));
        log('WEBRTC', 'Sent P2P hangup over DataChannel');
      } catch {
        // Ignore
      }
    }

    if (this.activeCallUnsub) {
      this.activeCallUnsub();
      this.activeCallUnsub = null;
    }

    if (callId && !this.signalingDeleted) {
      await this.#deleteSignalingDoc(callId, 'hangup');
    }

    if (this.controlChannel) {
      try {
        this.controlChannel.close();
      } catch {
        // Ignore
      }
      this.controlChannel = null;
    }

    if (this.screenStream) {
      for (const track of this.screenStream.getTracks()) {
        track.stop();
      }
      this.screenStream = null;
    }

    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.ontrack = null;
      this.pc.onconnectionstatechange = null;
      this.pc.oniceconnectionstatechange = null;
      this.pc.ondatachannel = null;
      try {
        this.pc.close();
      } catch {
        // Ignore
      }
      this.pc = null;
    }

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        track.stop();
      }
      this.localStream = null;
    }

    this.remoteStream = null;
    this.activeCallId = null;
    this.isConnected = false;
    this.isMuted = false;
    this.isVideoOff = false;
    this.isScreenSharing = false;
    this.processedCandidates.clear();
    this.pendingRemoteCandidates = [];

    this.onLocalStream?.(null);
    this.onRemoteStream?.(null);
    this.onCallEnded?.(reason);
    log('WEBRTC', reason, callId ? { callId } : undefined);
  }

  toggleMute() {
    if (!this.localStream) return false;
    this.isMuted = !this.isMuted;
    for (const track of this.localStream.getAudioTracks()) {
      track.enabled = !this.isMuted;
    }
    log('WEBRTC', this.isMuted ? 'Microphone muted' : 'Microphone unmuted');
    return this.isMuted;
  }

  toggleVideo() {
    if (!this.localStream) return false;
    this.isVideoOff = !this.isVideoOff;
    for (const track of this.localStream.getVideoTracks()) {
      track.enabled = !this.isVideoOff;
    }
    log('WEBRTC', this.isVideoOff ? 'Camera paused' : 'Camera resumed');
    return this.isVideoOff;
  }

  async #acquireLocalMedia(mediaType) {
    const constraints = {
      audio: true,
      video: mediaType === 'video',
    };
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      if (
        mediaType === 'video' &&
        (err?.name === 'NotFoundError' || err?.name === 'NotReadableError')
      ) {
        log(
          'WEBRTC',
          `Camera unavailable (${err.name}); falling back to audio-only stream`
        );
        this.localStream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: false,
        });
      } else {
        throw err;
      }
    }
    this.onLocalStream?.(this.localStream);
    log('WEBRTC', 'Acquired local media stream', {
      audioTracks: this.localStream.getAudioTracks().length,
      videoTracks: this.localStream.getVideoTracks().length,
    });
  }

  #createPeerConnection(callId, role, mediaType) {
    this.pc = new RTCPeerConnection(RTC_CONFIG);
    this.remoteStream = new MediaStream();
    this.onRemoteStream?.(this.remoteStream);

    for (const track of this.localStream.getTracks()) {
      this.pc.addTrack(track, this.localStream);
    }

    this.pc.ontrack = (event) => {
      const [stream] = event.streams;
      if (stream) {
        for (const track of stream.getTracks()) {
          if (!this.remoteStream.getTracks().some((t) => t.id === track.id)) {
            this.remoteStream.addTrack(track);
          }
        }
      } else if (event.track) {
        this.remoteStream.addTrack(event.track);
      }
      this.onRemoteStream?.(this.remoteStream);
    };

    const candidateField = role === 'caller' ? 'callerCandidates' : 'calleeCandidates';

    this.pc.onicecandidate = (event) => {
      if (!event.candidate || this.signalingDeleted || this.activeCallId !== callId) {
        return;
      }
      const callRef = doc(db, 'calls', callId);
      updateDoc(callRef, {
        [candidateField]: arrayUnion(event.candidate.toJSON()),
      }).catch(() => {});
    };

    const evaluateState = () => {
      if (!this.pc) return;
      const state = this.pc.connectionState || this.pc.iceConnectionState;

      if (state === 'connected' || state === 'completed') {
        this.#handleConnected(callId, mediaType);
      } else if (
        state === 'failed' ||
        state === 'closed' ||
        (this.isConnected && state === 'disconnected')
      ) {
        this.hangUp(false, `Peer connection ${state}`);
      }
    };

    this.pc.onconnectionstatechange = evaluateState;
    this.pc.oniceconnectionstatechange = evaluateState;
  }

  #attachControlChannel(channel) {
    this.controlChannel = channel;
    channel.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg?.type === 'hangup') {
          log('WEBRTC', 'Received P2P hangup over DataChannel');
          this.hangUp(false, 'Karşı taraf kapattı');
        }
      } catch {
        // Ignore
      }
    };
  }

  async #handleConnected(callId, mediaType) {
    if (this.isConnected) return;
    this.isConnected = true;

    log('WEBRTC', 'P2P connection established via STUN', { callId, mediaType });
    this.onCallStateChange?.({ state: 'connected', mediaType });

    if (this.activeCallUnsub) {
      this.activeCallUnsub();
      this.activeCallUnsub = null;
    }

    await this.#deleteSignalingDoc(callId, 'connected');
  }

  async #deleteSignalingDoc(callId, reason) {
    if (this.signalingDeleted) return;
    this.signalingDeleted = true;
    try {
      await deleteDoc(doc(db, 'calls', callId));
      log('FIRESTORE', `Deleted calls/${callId} signaling doc (${reason})`);
    } catch {
      // Already deleted
    }
  }

  async #processRemoteCandidates(candidates) {
    if (!Array.isArray(candidates) || !this.pc) return;

    for (const candidateInit of candidates) {
      const key = JSON.stringify(candidateInit);
      if (this.processedCandidates.has(key)) continue;
      this.processedCandidates.add(key);

      if (this.pc.currentRemoteDescription) {
        try {
          await this.pc.addIceCandidate(new RTCIceCandidate(candidateInit));
        } catch (err) {
          log('ERROR', 'Failed to add ICE candidate', err);
        }
      } else {
        this.pendingRemoteCandidates.push(candidateInit);
      }
    }
  }

  async #flushPendingCandidates() {
    if (!this.pc || !this.pc.currentRemoteDescription) return;
    while (this.pendingRemoteCandidates.length > 0) {
      const candidateInit = this.pendingRemoteCandidates.shift();
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(candidateInit));
      } catch (err) {
        log('ERROR', 'Failed to flush queued ICE candidate', err);
      }
    }
  }
}
