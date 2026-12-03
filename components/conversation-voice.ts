"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { errorText } from "@/src/shared/client";
import { conversationAudioLimit, conversationAudioRate, conversationRecordingMs } from "@/src/shared/types";

class VoiceRequestError extends Error {
  constructor(message: string, readonly retryAt: number) {
    super(message);
  }
}

async function voiceRequest(conversationId: string, body: Blob | string, signal: AbortSignal) {
  const response = await fetch(`/api/conversation/${conversationId}/voice`, {
    method: "POST",
    headers: { "Content-Type": typeof body === "string" ? "application/json" : body.type },
    body,
    signal,
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    const message = result?.error ?? "Voice is unavailable. Try again.";
    const retryAfter = response.headers.get("Retry-After");
    const retryAt = retryAfter && /^\d+$/.test(retryAfter)
      ? Date.now() + Number(retryAfter) * 1000
      : Date.parse(retryAfter ?? "");
    if (response.status === 429 && Number.isFinite(retryAt) && retryAt > Date.now()) {
      const time = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })
        .format(retryAt);
      throw new VoiceRequestError(`${message} Try again after ${time}.`, retryAt);
    }
    throw new Error(message);
  }
  return response;
}

type Capture = {
  request: AbortController;
  stream?: MediaStream;
  timer?: number;
};
type RecordingState = "idle" | "permission" | "recording" | "transcribing";

function releaseCapture(capture: Capture) {
  window.clearTimeout(capture.timer);
  capture.stream?.getTracks().forEach((track) => track.stop());
}

function recordedAudio(stream: MediaStream, capture: Capture, onStop: () => void) {
  const formats = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];
  const mimeType = formats.find((format) => MediaRecorder.isTypeSupported(format));
  const recorder = new MediaRecorder(stream, { ...(mimeType && { mimeType }), audioBitsPerSecond: 64_000 });
  const chunks: Blob[] = [];
  function stop() {
    if (recorder.state === "recording") recorder.stop();
  }
  const result = new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
    recorder.onerror = () => reject(new Error("Recording failed. Check your microphone and try again."));
    recorder.onstop = () => {
      releaseCapture(capture);
      onStop();
      resolve(new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type }));
    };
    recorder.start();
  });
  capture.timer = window.setTimeout(stop, conversationRecordingMs);
  return { stop, result };
}

export function useConversationRecording(conversationId: string, onTranscript: (text: string) => void) {
  const active = useRef<Capture | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const [state, setState] = useState<RecordingState>("idle");
  const [error, setError] = useState("");

  useEffect(() => () => {
    const capture = active.current;
    if (!capture) return;
    active.current = null;
    capture.request.abort();
    stop.current?.();
    releaseCapture(capture);
  }, []);

  async function toggle() {
    if (active.current) {
      stop.current?.();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Use a supported browser on localhost or HTTPS to record.");
      return;
    }
    const capture: Capture = { request: new AbortController() };
    active.current = capture;
    setError("");
    setState("permission");
    try {
      capture.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (capture.request.signal.aborted) return;
      const recording = recordedAudio(capture.stream, capture, () => {
        if (active.current !== capture) return;
        stop.current = null;
        if (!capture.request.signal.aborted) setState("transcribing");
      });
      stop.current = recording.stop;
      setState("recording");
      const blob = await recording.result;
      if (capture.request.signal.aborted) return;
      if (!blob.size) throw new Error("No audio was recorded. Try again.");
      if (blob.size > conversationAudioLimit) throw new Error("The recording is too large. Try a shorter message.");
      const response = await voiceRequest(conversationId, blob, capture.request.signal);
      const { text } = await response.json() as { text: string };
      if (!capture.request.signal.aborted) onTranscript(text);
    } catch (problem) {
      if (!capture.request.signal.aborted) {
        setError(problem instanceof DOMException
          ? "The microphone is unavailable. Check your browser permissions and microphone."
          : errorText(problem));
      }
    } finally {
      releaseCapture(capture);
      if (active.current === capture) {
        active.current = null;
        stop.current = null;
        setState("idle");
      }
    }
  }

  return { state, error, toggle };
}

type Playback = { request: AbortController; sources: Set<AudioBufferSourceNode> };
const recentReplyAudio = 12;

function stopPlayback(playback: Playback | null) {
  playback?.request.abort();
  playback?.sources.forEach((source) => source.stop());
}

export function useConversationPlayback(conversationId: string) {
  const context = useRef<AudioContext | null>(null);
  const active = useRef<Playback | null>(null);
  const cached = useRef(new Map<string, AudioBuffer[]>());
  const limit = useRef<VoiceRequestError | null>(null);
  const [playing, setPlaying] = useState("");
  const [error, setError] = useState("");

  const stop = useCallback(() => {
    stopPlayback(active.current);
    active.current = null;
    setPlaying("");
  }, []);

  const prepare = useCallback(() => {
    if (typeof AudioContext === "undefined") return;
    context.current ??= new AudioContext();
    if (context.current.state !== "running") void context.current.resume().catch(() => {});
  }, []);

  useEffect(() => () => {
    stopPlayback(active.current);
    active.current = null;
    void context.current?.close().catch(() => {});
    context.current = null;
  }, []);

  const play = useCallback(async (turnId: string, automatic = false) => {
    if (automatic && context.current?.state !== "running") return;
    const replay = cached.current.get(turnId);
    if (!replay && limit.current && limit.current.retryAt > Date.now()) {
      setError(limit.current.message);
      return;
    }
    stop();
    setError("");
    const playback: Playback = { request: new AbortController(), sources: new Set() };
    active.current = playback;
    const { signal } = playback.request;
    setPlaying(turnId);
    try {
      prepare();
      const audio = context.current;
      if (!audio) throw new Error("This browser does not support reply audio.");
      const buffers: AudioBuffer[] = [];
      let end = 0;
      let lastSound = Promise.resolve();
      function queue(buffer: AudioBuffer, output: AudioContext) {
        const source = output.createBufferSource();
        source.buffer = buffer;
        source.connect(output.destination);
        end = end > output.currentTime ? end : output.currentTime + 0.06;
        playback.sources.add(source);
        lastSound = new Promise<void>((resolve) => {
          source.onended = () => {
            playback.sources.delete(source);
            source.disconnect();
            resolve();
          };
        });
        source.start(end);
        end += buffer.duration;
      }
      if (replay) {
        cached.current.delete(turnId);
        cached.current.set(turnId, replay);
        for (const buffer of replay) queue(buffer, audio);
      } else {
        const response = await voiceRequest(conversationId, JSON.stringify({ turnId }), signal);
        const reader = response.body?.getReader();
        if (!reader) throw new Error("No reply audio was received. Try playing it again.");
        let carry: number | undefined;
        for (;;) {
          const { value, done } = await reader.read();
          signal.throwIfAborted();
          if (done) break;
          const bytes = new Uint8Array(value.length + (carry === undefined ? 0 : 1));
          if (carry !== undefined) bytes[0] = carry;
          bytes.set(value, bytes.length - value.length);
          const length = Math.floor(bytes.length / 2);
          carry = bytes.length % 2 ? bytes[bytes.length - 1] : undefined;
          if (!length) continue;
          const pcm = new DataView(bytes.buffer);
          const buffer = audio.createBuffer(1, length, conversationAudioRate);
          const samples = buffer.getChannelData(0);
          for (let i = 0; i < length; i++) samples[i] = pcm.getInt16(i * 2, true) / 32768;
          queue(buffer, audio);
          buffers.push(buffer);
        }
        if (!buffers.length || carry !== undefined) throw new Error("The reply audio was incomplete. Try playing it again.");
        cached.current.set(turnId, buffers);
        const oldest = cached.current.keys().next().value;
        if (cached.current.size > recentReplyAudio && oldest !== undefined) cached.current.delete(oldest);
      }
      await lastSound;
    } catch (problem) {
      if (!signal.aborted) {
        if (problem instanceof VoiceRequestError) limit.current = problem;
        setError(errorText(problem));
        stopPlayback(playback);
      }
    } finally {
      if (active.current === playback) {
        active.current = null;
        setPlaying("");
      }
    }
  }, [conversationId, prepare, stop]);

  return { playing, error, prepare, play, stop };
}
