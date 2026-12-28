import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Mic,
  Search,
  Send,
  ShieldAlert,
  Square,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { UI_STRINGS } from '../core/i18n';
import type {
  CitizenTicketView,
  DemoScenario,
  DraftComplaint,
  PublicBootstrapPayload,
  SupportedLanguage,
} from '../core/types';
import {
  confirmGrievanceDraft,
  submitCitizenAction,
  submitIntakeDraft,
  trackCitizenTicket,
  transcribeVoiceNote,
} from '../utils/api';
import { formatTimestamp, statusTextColor } from '../utils/format';

interface CitizenPortalProps {
  lang: SupportedLanguage;
  onChangeLang: (lang: SupportedLanguage) => void;
  categories: PublicBootstrapPayload['categories'];
  talukas: string[];
  demoScenarios: DemoScenario[];
  onTicketSubmitted?: () => void;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function speechLocale(lang: SupportedLanguage): string {
  if (lang === 'mr') return 'mr-IN';
  if (lang === 'hi') return 'hi-IN';
  return 'en-IN';
}

export function CitizenPortal({
  lang,
  onChangeLang,
  categories,
  talukas,
  demoScenarios,
  onTicketSubmitted,
}: CitizenPortalProps) {
  const t = UI_STRINGS[lang];

  const [inputText, setInputText] = useState('');
  const [citizenName, setCitizenName] = useState('');
  const [citizenContact, setCitizenContact] = useState('');
  const [draft, setDraft] = useState<DraftComplaint | null>(null);
  const [submittedReceipt, setSubmittedReceipt] = useState<{
    ticket: CitizenTicketView;
    trackingCode: string;
    ackMessage: string;
  } | null>(null);
  const [copiedField, setCopiedField] = useState<'ref' | 'code' | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Voice recording & live transcription state
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceMode, setVoiceMode] = useState<'live' | 'audio' | null>(null);
  const [voiceTranscriptNotice, setVoiceTranscriptNotice] = useState('');
  const [lastInputWasVoice, setLastInputWasVoice] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const speechRecRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceBaseTextRef = useRef('');
  const voiceFinalRef = useRef('');
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  // Private ticket tracker state (reference number + private tracking code)
  const [trackRefInput, setTrackRefInput] = useState('');
  const [trackCodeInput, setTrackCodeInput] = useState('');
  const [trackedTicket, setTrackedTicket] = useState<CitizenTicketView | null>(null);
  const [trackedCodeVerified, setTrackedCodeVerified] = useState('');
  const [trackingBusy, setTrackingBusy] = useState(false);
  const [trackError, setTrackError] = useState('');
  const [trackFeedback, setTrackFeedback] = useState('');
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [disputeReason, setDisputeReason] = useState('');
  const [trackActionBusy, setTrackActionBusy] = useState(false);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (speechRecRef.current) {
        try {
          speechRecRef.current.stop();
        } catch {
          // Ignore already stopped recognition
        }
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  const stopTimer = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const startTimer = () => {
    stopTimer();
    setRecordSeconds(0);
    timerRef.current = window.setInterval(() => {
      setRecordSeconds((s) => s + 1);
    }, 1000);
  };

  const copyValue = async (text: string, field: 'ref' | 'code') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const runIntakeAnalysis = async (opts: {
    text: string;
    preferredLang?: SupportedLanguage;
    name?: string;
    contact?: string;
    inputMode?: 'text' | 'voice';
  }) => {
    setErrorMsg('');
    setSubmittedReceipt(null);
    setVoiceTranscriptNotice('');
    setAnalyzing(true);

    try {
      const res = await submitIntakeDraft({
        text: opts.text,
        preferredLanguage: opts.preferredLang ?? lang,
        citizenName: opts.name ?? citizenName,
        citizenContact: opts.contact ?? citizenContact,
      });

      setDraft({ ...res.draft, input_mode: opts.inputMode ?? 'text' });
      setInputText('');
      setLastInputWasVoice(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to review complaint right now.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSubmitText = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || analyzing || transcribing || recording) return;
    void runIntakeAnalysis({
      text: inputText.trim(),
      inputMode: lastInputWasVoice ? 'voice' : 'text',
    });
  };

  const handleStartRecording = async () => {
    setErrorMsg('');
    setVoiceTranscriptNotice('');

    const SpeechRecCtor = getSpeechRecognitionCtor();
    if (SpeechRecCtor) {
      try {
        const recognition = new SpeechRecCtor();
        recognition.lang = speechLocale(lang);
        recognition.continuous = true;
        recognition.interimResults = true;
        voiceBaseTextRef.current = inputText.trim();
        voiceFinalRef.current = '';

        recognition.onresult = (ev) => {
          let interim = '';
          let addedFinal = '';
          for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
            const res = ev.results[i];
            const chunk = res[0]?.transcript ?? '';
            if (res.isFinal) {
              addedFinal += `${chunk} `;
            } else {
              interim += chunk;
            }
          }
          if (addedFinal) {
            voiceFinalRef.current = `${voiceFinalRef.current}${addedFinal}`.replace(/\s+/g, ' ');
          }
          const combined = [voiceBaseTextRef.current, voiceFinalRef.current.trim(), interim.trim()]
            .filter(Boolean)
            .join(' ');
          setInputText(combined);
        };

        recognition.onerror = (ev) => {
          const code = ev.error ?? '';
          if (code === 'not-allowed' || code === 'service-not-allowed') {
            setErrorMsg('Microphone permission was denied. Allow access or type your complaint.');
          } else if (code !== 'no-speech' && code !== 'aborted') {
            setErrorMsg(`Voice input stopped (${code}). You can type or edit directly.`);
          }
        };

        recognition.onend = () => {
          stopTimer();
          setRecording(false);
          setVoiceMode(null);
          setRecordSeconds(0);
          speechRecRef.current = null;
          if (voiceFinalRef.current.trim()) {
            setLastInputWasVoice(true);
            setVoiceTranscriptNotice(t.voiceReadyHint);
          }
        };

        speechRecRef.current = recognition;
        setVoiceMode('live');
        setRecording(true);
        startTimer();
        recognition.start();
        return;
      } catch {
        speechRecRef.current = null;
        setVoiceMode(null);
        setRecording(false);
        stopTimer();
      }
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErrorMsg('Voice recording is not supported in this browser. Please type your complaint.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        stopTimer();
        setRecording(false);
        setVoiceMode(null);
        setRecordSeconds(0);

        const mimeType = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mimeType });
        if (blob.size < 400) {
          setErrorMsg('Recording was too short. Please try again.');
          return;
        }
        setTranscribing(true);
        setVoiceTranscriptNotice(t.transcribingHint);
        const reader = new FileReader();
        reader.onloadend = () => {
          const dataUrl = String(reader.result ?? '');
          const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
          void transcribeVoiceNote({
            audioBase64: base64,
            audioMimeType: mimeType.split(';')[0],
            preferredLanguage: lang,
          })
            .then((res) => {
              setInputText((prev) =>
                [prev.trim(), res.transcript.trim()].filter(Boolean).join(' '),
              );
              onChangeLang(res.language);
              setLastInputWasVoice(true);
              setVoiceTranscriptNotice(t.voiceReadyHint);
            })
            .catch((err) => {
              setVoiceTranscriptNotice('');
              setErrorMsg(err instanceof Error ? err.message : 'Could not convert voice to text.');
            })
            .finally(() => {
              setTranscribing(false);
            });
        };
        reader.readAsDataURL(blob);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setVoiceMode('audio');
      setRecording(true);
      startTimer();
    } catch {
      setErrorMsg('Microphone permission was denied. Allow access or type your complaint.');
    }
  };

  const handleStopRecording = () => {
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // Ignore stop error
      }
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleScenarioClick = (scenario: DemoScenario) => {
    onChangeLang(scenario.language);
    setCitizenName(scenario.citizen_name);
    setCitizenContact(scenario.citizen_contact);
    setInputText(scenario.text);
    setLastInputWasVoice(false);
    setVoiceTranscriptNotice('');
    setSubmittedReceipt(null);
    setDraft(null);
    setErrorMsg('');
  };

  const handleConfirmSubmit = async () => {
    if (!draft || confirming) return;
    setConfirming(true);
    setErrorMsg('');
    try {
      const res = await confirmGrievanceDraft({
        ...draft,
        citizen_name: citizenName.trim() || draft.citizen_name || 'Citizen Applicant',
        citizen_contact: citizenContact.trim() || draft.citizen_contact || '',
      });
      setSubmittedReceipt({
        ticket: res.ticket,
        trackingCode: res.tracking_code,
        ackMessage: res.ack_message ?? '',
      });
      setDraft(null);
      // Pre-fill private tracking card so the citizen can immediately verify or reopen their own complaint
      setTrackRefInput(res.ticket.ref_number);
      setTrackCodeInput(res.tracking_code);
      setTrackedTicket(res.ticket);
      setTrackedCodeVerified(res.tracking_code);
      setTrackError('');
      setTrackFeedback('');
      setDisputeOpen(false);
      onTicketSubmitted?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit complaint.');
    } finally {
      setConfirming(false);
    }
  };

  const handleTrackLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackRefInput.trim() || !trackCodeInput.trim() || trackingBusy) return;
    setTrackingBusy(true);
    setTrackError('');
    setTrackFeedback('');
    setDisputeOpen(false);
    try {
      const res = await trackCitizenTicket({
        refNumber: trackRefInput.trim(),
        trackingCode: trackCodeInput.trim(),
      });
      setTrackedTicket(res.ticket);
      setTrackedCodeVerified(trackCodeInput.trim());
    } catch (err) {
      setTrackedTicket(null);
      setTrackedCodeVerified('');
      setTrackError(err instanceof Error ? err.message : t.trackNotFound);
    } finally {
      setTrackingBusy(false);
    }
  };

  const handleCitizenConfirm = async () => {
    if (!trackedTicket || !trackedCodeVerified || trackActionBusy) return;
    setTrackActionBusy(true);
    setTrackFeedback('');
    setTrackError('');
    try {
      const res = await submitCitizenAction({
        refNumber: trackedTicket.ref_number,
        trackingCode: trackedCodeVerified,
        action: 'confirm',
      });
      setTrackedTicket(res.ticket);
      setTrackFeedback(t.confirmedThanks);
      onTicketSubmitted?.();
    } catch (err) {
      setTrackError(err instanceof Error ? err.message : 'Could not update status.');
    } finally {
      setTrackActionBusy(false);
    }
  };

  const handleCitizenDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackedTicket || !trackedCodeVerified || trackActionBusy) return;
    if (disputeReason.trim().length < 5) {
      setTrackError(t.disputePrompt);
      return;
    }
    setTrackActionBusy(true);
    setTrackFeedback('');
    setTrackError('');
    try {
      const res = await submitCitizenAction({
        refNumber: trackedTicket.ref_number,
        trackingCode: trackedCodeVerified,
        action: 'dispute',
        reason: disputeReason.trim(),
      });
      setTrackedTicket(res.ticket);
      setDisputeReason('');
      setDisputeOpen(false);
      setTrackFeedback(t.statusMap[res.ticket.status]);
      onTicketSubmitted?.();
    } catch (err) {
      setTrackError(err instanceof Error ? err.message : 'Could not reopen complaint.');
    } finally {
      setTrackActionBusy(false);
    }
  };

  const selectedCategory = draft
    ? categories.find((c) => c.category_id === draft.category_id)
    : undefined;

  const hasUnknownField = Boolean(
    draft && (!draft.category_id || draft.category_unknown || !draft.taluka || draft.taluka_unknown),
  );

  const urgencyLabel = (level: DraftComplaint['urgency']) => {
    if (level === 'critical') return t.urgencyCritical;
    if (level === 'high') return t.urgencyHigh;
    if (level === 'medium') return t.urgencyMedium;
    return t.urgencyLow;
  };

  return (
    <div className="space-y-5">
      {/* Compact Header — keeps the complaint box above the fold on mobile */}
      <section className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl text-balance">
            {t.heroTitle}
          </h1>
          <p className="max-w-2xl text-sm text-slate-600 leading-relaxed">
            {t.heroSubtitle}
          </p>
        </div>

        <div
          className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 shrink-0"
          role="group"
          aria-label="Language"
        >
          {(['en', 'hi', 'mr'] as SupportedLanguage[]).map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => onChangeLang(code)}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                lang === code
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {code === 'en' ? 'English' : code === 'hi' ? 'हिन्दी' : 'मराठी'}
            </button>
          ))}
        </div>
      </section>

      {/* Main Split: Complaint Box FIRST (above the fold on mobile) + Review/Receipt Panel */}
      <div className="grid gap-5 lg:grid-cols-12 items-start">
        {/* Complaint Box */}
        <section className="lg:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
            <h2 className="text-sm font-semibold text-slate-900">{t.intakeHeading}</h2>
            {inputText && !recording && !transcribing && (
              <button
                type="button"
                onClick={() => {
                  setInputText('');
                  setLastInputWasVoice(false);
                  setVoiceTranscriptNotice('');
                }}
                className="text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                {t.clearBtn}
              </button>
            )}
          </div>

          <form onSubmit={handleSubmitText} className="p-4 sm:p-5 space-y-3.5">
            <div>
              <label
                htmlFor="complaint-input"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                {recording && voiceMode === 'live' ? t.complaintLabelLive : t.complaintLabel}
              </label>
              <textarea
                id="complaint-input"
                rows={4}
                value={inputText}
                onChange={(e) => {
                  setInputText(e.target.value);
                  if (lastInputWasVoice && !e.target.value.trim()) {
                    setLastInputWasVoice(false);
                  }
                }}
                placeholder={t.complaintPlaceholder}
                className={`w-full resize-none rounded-lg border bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                  recording
                    ? 'border-blue-600 ring-2 ring-blue-100'
                    : 'border-slate-200 focus:border-blue-700 focus:ring-blue-100'
                }`}
              />
              {(recording || transcribing || voiceTranscriptNotice) && (
                <p
                  className={`mt-1.5 text-xs ${
                    recording || transcribing ? 'text-blue-800 font-medium' : 'text-emerald-700'
                  }`}
                  role="status"
                >
                  {recording
                    ? voiceMode === 'live'
                      ? t.listeningHint
                      : t.recordingAudioHint
                    : voiceTranscriptNotice}
                </p>
              )}
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <div>
                <label htmlFor="citizen-name" className="sr-only">
                  {t.namePlaceholder}
                </label>
                <input
                  id="citizen-name"
                  type="text"
                  value={citizenName}
                  onChange={(e) => setCitizenName(e.target.value)}
                  placeholder={t.namePlaceholder}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-100"
                />
              </div>
              <div>
                <label htmlFor="citizen-contact" className="sr-only">
                  {t.contactPlaceholder}
                </label>
                <input
                  id="citizen-contact"
                  type="text"
                  value={citizenContact}
                  onChange={(e) => setCitizenContact(e.target.value)}
                  placeholder={t.contactPlaceholder}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-100"
                />
              </div>
            </div>

            {errorMsg && (
              <div
                className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
                role="alert"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
              {!recording ? (
                <button
                  type="button"
                  onClick={handleStartRecording}
                  disabled={analyzing || transcribing}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  <Mic className="h-4 w-4 text-blue-800" aria-hidden="true" />
                  <span>{transcribing ? t.transcribingBtn : t.speakBtn}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStopRecording}
                  className="inline-flex items-center gap-2 rounded-lg bg-red-700 px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-red-800 transition-colors whitespace-nowrap tabular-nums"
                >
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  <span>
                    {voiceMode === 'live'
                      ? `${t.stopSpeakingBtn} (${recordSeconds}s)`
                      : `${t.stopTranscribeBtn} (${recordSeconds}s)`}
                  </span>
                </button>
              )}

              <button
                type="submit"
                disabled={analyzing || transcribing || recording || !inputText.trim()}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{analyzing ? t.analyzingBtn : t.analyzeBtn}</span>
              </button>
            </div>

            {analyzing && (
              <p className="text-xs text-blue-800" role="status">
                {t.extractingMsg}
              </p>
            )}
          </form>

          {/* Compact example starters moved BELOW the complaint box */}
          <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-3 sm:px-5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-500">{t.sampleLabel}</span>
              {demoScenarios.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => handleScenarioClick(sc)}
                  disabled={analyzing || recording}
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-blue-700 hover:text-blue-900 disabled:opacity-60 transition-colors"
                >
                  {sc.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Right: Review Draft / Private Receipt / Plain-Language Help */}
        <section className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          {draft ? (
            <div className="space-y-4">
              <div className="border-b border-slate-100 pb-3">
                <h2 className="text-sm font-semibold text-slate-900">{t.draftHeading}</h2>
                <p className="mt-0.5 text-xs text-slate-500">{t.draftSub}</p>
              </div>

              {(selectedCategory?.is_sensitive || selectedCategory?.identity_hidden) && (
                <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
                  <div className="space-y-0.5">
                    <div className="font-semibold">{t.privateNoticeTitle}</div>
                    <p className="text-red-800 leading-relaxed">{t.privateNoticeBody}</p>
                  </div>
                </div>
              )}

              {hasUnknownField && (
                <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                  <div className="space-y-0.5">
                    <div className="font-semibold">{t.unknownFieldsTitle}</div>
                    <p className="text-amber-800 leading-relaxed">{t.unknownFieldsBody}</p>
                  </div>
                </div>
              )}

              <div className="space-y-3">
                <div>
                  <label htmlFor="draft-category" className="block text-xs font-medium text-slate-600 mb-1">
                    {t.categoryLabel}
                  </label>
                  <select
                    id="draft-category"
                    value={draft.category_id}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) {
                        setDraft({
                          ...draft,
                          category_id: '',
                          category_name: '',
                          subcategory: '',
                          category_unknown: true,
                        });
                        return;
                      }
                      const cat = categories.find((c) => c.category_id === val);
                      if (cat) {
                        setDraft({
                          ...draft,
                          category_id: cat.category_id,
                          category_name: cat.category_name,
                          subcategory: cat.subcategory,
                          category_unknown: false,
                        });
                      }
                    }}
                    className={`w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-700 focus:outline-none ${
                      !draft.category_id || draft.category_unknown
                        ? 'border-amber-400'
                        : 'border-slate-200'
                    }`}
                  >
                    <option value="">{t.selectCategoryPlaceholder}</option>
                    {categories.map((cat) => (
                      <option key={cat.category_id} value={cat.category_id}>
                        {cat.category_name} — {cat.subcategory}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="draft-taluka" className="block text-xs font-medium text-slate-600 mb-1">
                      {t.talukaLabel}
                    </label>
                    <select
                      id="draft-taluka"
                      value={draft.taluka}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          taluka: e.target.value,
                          taluka_unknown: !e.target.value,
                        })
                      }
                      className={`w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-700 focus:outline-none ${
                        !draft.taluka || draft.taluka_unknown
                          ? 'border-amber-400'
                          : 'border-slate-200'
                      }`}
                    >
                      <option value="">{t.selectTalukaPlaceholder}</option>
                      {talukas.map((tal) => (
                        <option key={tal} value={tal}>
                          {tal}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="draft-urgency" className="block text-xs font-medium text-slate-600 mb-1">
                      {t.urgencyLabel}
                    </label>
                    <select
                      id="draft-urgency"
                      value={draft.urgency}
                      onChange={(e) =>
                        setDraft({ ...draft, urgency: e.target.value as DraftComplaint['urgency'] })
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-700 focus:outline-none"
                    >
                      <option value="low">{urgencyLabel('low')}</option>
                      <option value="medium">{urgencyLabel('medium')}</option>
                      <option value="high">{urgencyLabel('high')}</option>
                      <option value="critical">{urgencyLabel('critical')}</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="draft-locality" className="block text-xs font-medium text-slate-600 mb-1">
                    {t.landmarkLabel}
                  </label>
                  <input
                    id="draft-locality"
                    type="text"
                    value={draft.locality}
                    onChange={(e) => setDraft({ ...draft, locality: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-700 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="draft-description" className="block text-xs font-medium text-slate-600 mb-1">
                    {t.descriptionLabel}
                  </label>
                  <textarea
                    id="draft-description"
                    rows={3}
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                    className="w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-700 focus:outline-none"
                  />
                </div>

                {draft.missing_details.length > 0 && (
                  <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    <span className="font-semibold">{t.missingDetailsLabel}:</span>{' '}
                    {draft.missing_details.join(', ')}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleConfirmSubmit}
                  disabled={confirming}
                  className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-blue-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>{confirming ? t.submittingBtn : t.confirmSubmitBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  disabled={confirming}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                >
                  {t.discardBtn}
                </button>
              </div>
            </div>
          ) : submittedReceipt ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-emerald-700">
                <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                <h2 className="text-sm font-semibold">{t.receiptTitle}</h2>
              </div>

              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 leading-relaxed">
                {t.receiptSaveCodeNote}
              </p>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                  <div>
                    <div className="text-[11px] font-medium text-slate-500">{t.refNumberLabel}</div>
                    <div className="font-mono text-base font-bold text-slate-900 tabular-nums">
                      {submittedReceipt.ticket.ref_number}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyValue(submittedReceipt.ticket.ref_number, 'ref')}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    {copiedField === 'ref' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{copiedField === 'ref' ? t.copiedBtn : t.copyBtn}</span>
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2.5">
                  <div>
                    <div className="flex items-center gap-1 text-[11px] font-medium text-blue-800">
                      <KeyRound className="h-3 w-3" aria-hidden="true" />
                      <span>{t.trackingCodeLabel}</span>
                    </div>
                    <div className="font-mono text-base font-bold text-blue-950 tabular-nums">
                      {submittedReceipt.trackingCode}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyValue(submittedReceipt.trackingCode, 'code')}
                    className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-white px-2.5 py-1.5 text-xs font-medium text-blue-900 hover:bg-blue-50"
                  >
                    {copiedField === 'code' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{copiedField === 'code' ? t.copiedBtn : t.copyBtn}</span>
                  </button>
                </div>
              </div>

              {submittedReceipt.ackMessage && (
                <p className="text-xs text-slate-700 leading-relaxed bg-slate-50 rounded-lg px-3.5 py-2.5 border border-slate-100">
                  {submittedReceipt.ackMessage}
                </p>
              )}

              <dl className="divide-y divide-slate-100 text-xs">
                <div className="flex justify-between gap-4 py-2">
                  <dt className="text-slate-500">{t.statusLabel}</dt>
                  <dd className={`font-semibold text-right ${statusTextColor(submittedReceipt.ticket.status)}`}>
                    {t.statusMap[submittedReceipt.ticket.status]}
                  </dd>
                </div>
                <div className="flex justify-between gap-4 py-2">
                  <dt className="text-slate-500">{t.departmentLabel}</dt>
                  <dd className="font-medium text-slate-900 text-right">
                    {submittedReceipt.ticket.department_name}
                  </dd>
                </div>
                <div className="flex justify-between gap-4 py-2">
                  <dt className="text-slate-500">{t.expectedTimelineLabel}</dt>
                  <dd className="font-medium text-slate-900 text-right tabular-nums">
                    {submittedReceipt.ticket.sla_days} {t.daysWord}
                  </dd>
                </div>
              </dl>

              <button
                type="button"
                onClick={() => setSubmittedReceipt(null)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {t.fileAnotherBtn}
              </button>
            </div>
          ) : (
            <div className="space-y-3 py-2 text-sm text-slate-600">
              <h2 className="text-sm font-semibold text-slate-900">{t.draftEmptyTitle}</h2>
              <p className="text-xs leading-relaxed text-slate-500">{t.draftEmptyBody}</p>
              <div className="border-t border-slate-100 pt-3.5 space-y-2 text-xs text-slate-600 leading-relaxed">
                <div className="font-semibold text-slate-800">{t.safeguardTitle}</div>
                <p>1. {t.safeguard1}</p>
                <p>2. {t.safeguard2}</p>
                <p>3. {t.safeguard3}</p>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Private "Track my complaint" Box */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{t.trackHeading}</h2>
          <p className="text-xs text-slate-500 mt-0.5">{t.trackSub}</p>
        </div>

        <form onSubmit={handleTrackLookup} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] items-end">
          <div>
            <label htmlFor="track-ref" className="block text-xs font-medium text-slate-600 mb-1">
              {t.refNumberLabel}
            </label>
            <input
              id="track-ref"
              type="text"
              value={trackRefInput}
              onChange={(e) => setTrackRefInput(e.target.value)}
              placeholder={t.trackRefPlaceholder}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:bg-white focus:border-blue-700 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="track-code" className="block text-xs font-medium text-slate-600 mb-1">
              {t.trackingCodeLabel}
            </label>
            <input
              id="track-code"
              type="text"
              value={trackCodeInput}
              onChange={(e) => setTrackCodeInput(e.target.value)}
              placeholder={t.trackCodePlaceholder}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:bg-white focus:border-blue-700 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={trackingBusy || !trackRefInput.trim() || !trackCodeInput.trim()}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{trackingBusy ? t.checkingBtn : t.checkStatusBtn}</span>
          </button>
        </form>

        {trackError && (
          <div
            className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
            role="alert"
          >
            {trackError}
          </div>
        )}

        {trackedTicket ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono font-bold text-slate-900 tabular-nums">
                    {trackedTicket.ref_number}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className={`font-semibold ${statusTextColor(trackedTicket.status)}`}>
                    {t.statusMap[trackedTicket.status]}
                  </span>
                  {trackedTicket.identity_hidden && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-red-700">{t.protectedLabel}</span>
                    </>
                  )}
                </div>
                <div className="mt-1 text-sm font-semibold text-slate-900">
                  {trackedTicket.category_name} — {trackedTicket.subcategory}
                </div>
                <div className="mt-0.5 text-xs text-slate-500">
                  {trackedTicket.department_name} · {trackedTicket.taluka} · {trackedTicket.locality} ·{' '}
                  <span className="tabular-nums">{formatTimestamp(trackedTicket.updated_at)}</span>
                </div>
              </div>
              <div className="text-xs text-slate-600 tabular-nums">
                {t.expectedTimelineLabel}: <strong>{trackedTicket.sla_days} {t.daysWord}</strong>
              </div>
            </div>

            <p className="text-xs text-slate-700 leading-relaxed">{trackedTicket.description}</p>

            {trackedTicket.resolution_note && (
              <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs text-slate-700">
                <span className="font-semibold text-slate-900">{t.resolutionNoteLabel}:</span>{' '}
                {trackedTicket.resolution_note}
              </div>
            )}

            {trackedTicket.dispute_reason && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                <span className="font-semibold">{t.disputeLoggedLabel}:</span>{' '}
                {trackedTicket.dispute_reason}
              </div>
            )}

            {(trackedTicket.status === 'auto_resolved' ||
              trackedTicket.status === 'resolved' ||
              trackedTicket.status === 'in_progress' ||
              trackedTicket.status === 'open') && (
              <div className="space-y-3 pt-1">
                <div className="flex flex-wrap gap-2">
                  {(trackedTicket.status === 'auto_resolved' ||
                    trackedTicket.status === 'resolved') &&
                    !trackedTicket.citizen_confirmed && (
                      <button
                        type="button"
                        onClick={handleCitizenConfirm}
                        disabled={trackActionBusy}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t.confirmResolutionBtn}</span>
                      </button>
                    )}

                  <button
                    type="button"
                    onClick={() => setDisputeOpen((open) => !open)}
                    disabled={trackActionBusy}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60 whitespace-nowrap"
                  >
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t.disputeReopenBtn}</span>
                  </button>
                </div>

                {disputeOpen && (
                  <form onSubmit={handleCitizenDispute} className="space-y-2.5">
                    <label htmlFor="dispute-reason" className="block text-xs font-medium text-slate-700">
                      {t.disputePrompt}
                    </label>
                    <textarea
                      id="dispute-reason"
                      rows={2}
                      value={disputeReason}
                      onChange={(e) => setDisputeReason(e.target.value)}
                      placeholder={t.disputePlaceholder}
                      className="w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-red-600 focus:outline-none"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="submit"
                        disabled={trackActionBusy}
                        className="rounded-lg bg-red-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-60"
                      >
                        {trackActionBusy ? t.reopeningBtn : t.submitDisputeBtn}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDisputeOpen(false)}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
                      >
                        {t.cancelBtn}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {trackFeedback && (
              <p className="text-xs font-medium text-emerald-800" role="status">
                {trackFeedback}
              </p>
            )}
          </div>
        ) : (
          <p className="text-xs text-slate-500">{t.trackEmptyHint}</p>
        )}
      </section>
    </div>
  );
}
