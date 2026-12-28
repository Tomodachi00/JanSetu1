import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Mic,
  Search,
  Send,
  ShieldAlert,
  Square,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  DemoScenario,
  DraftComplaint,
  GrievanceCategory,
  PipelineTrace,
  SupportedLanguage,
  Ticket,
} from '../core/types';
import {
  confirmGrievanceDraft,
  submitCitizenAction,
  submitIntakeDraft,
  transcribeVoiceNote,
} from '../utils/api';
import {
  formatStatusLabel,
  formatTimestamp,
  languageLabel,
  slaRiskLabel,
  slaRiskTextColor,
  statusTextColor,
} from '../utils/format';

interface CitizenPortalProps {
  categories: GrievanceCategory[];
  talukas: string[];
  tickets: Ticket[];
  demoScenarios: DemoScenario[];
  onStateUpdated: (ticket: Ticket, trace?: PipelineTrace, ackMessage?: string) => void;
  onRefreshState: () => Promise<void>;
  onOpenTrace: (traceId: string) => void;
  onOpenTicketInQueue: (refNumber: string) => void;
}

interface ChatEntry {
  id: string;
  role: 'citizen' | 'assistant';
  text: string;
  language: SupportedLanguage;
  mode?: 'text' | 'voice';
  timestamp: string;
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
  categories,
  talukas,
  tickets,
  demoScenarios,
  onStateUpdated,
  onRefreshState,
  onOpenTrace,
  onOpenTicketInQueue,
}: CitizenPortalProps) {
  const [preferredLanguage, setPreferredLanguage] = useState<SupportedLanguage>('en');
  const [inputText, setInputText] = useState('');
  const [citizenName, setCitizenName] = useState('');
  const [citizenContact, setCitizenContact] = useState('');
  const [chatHistory, setChatHistory] = useState<ChatEntry[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Describe your grievance in English, Hindi (हिन्दी), or Marathi (मराठी) — by typing or recording a voice note. I will extract a structured draft for your confirmation before submission.',
      language: 'en',
      timestamp: new Date().toISOString(),
    },
  ]);
  const [draft, setDraft] = useState<DraftComplaint | null>(null);
  const [submittedTicket, setSubmittedTicket] = useState<Ticket | null>(null);
  const [submittedAck, setSubmittedAck] = useState<string>('');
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

  // Ticket tracker & dispute loop state
  const [lookupQuery, setLookupQuery] = useState('');
  const [selectedTrackRef, setSelectedTrackRef] = useState<string>(tickets[0]?.ref_number ?? '');
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [disputeReason, setDisputeReason] = useState('');
  const [trackBusy, setTrackBusy] = useState(false);
  const [trackFeedback, setTrackFeedback] = useState('');

  useEffect(() => {
    if (!selectedTrackRef && tickets.length > 0) {
      setSelectedTrackRef(tickets[0].ref_number);
    }
  }, [tickets, selectedTrackRef]);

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

  const trackedTicket =
    tickets.find((t) => t.ref_number.toLowerCase() === selectedTrackRef.toLowerCase()) ??
    null;

  const matchingTickets = lookupQuery.trim()
    ? tickets.filter(
        (t) =>
          t.ref_number.toLowerCase().includes(lookupQuery.trim().toLowerCase()) ||
          t.taluka.toLowerCase().includes(lookupQuery.trim().toLowerCase()) ||
          t.subcategory.toLowerCase().includes(lookupQuery.trim().toLowerCase()),
      )
    : tickets.slice(0, 6);

  const runIntakeAnalysis = async (opts: {
    text?: string;
    audioBase64?: string;
    audioMimeType?: string;
    lang?: SupportedLanguage;
    name?: string;
    contact?: string;
    inputMode?: 'text' | 'voice';
  }) => {
    setErrorMsg('');
    setSubmittedTicket(null);
    setSubmittedAck('');
    setVoiceTranscriptNotice('');
    setAnalyzing(true);

    const lang = opts.lang ?? preferredLanguage;
    const mode = opts.inputMode ?? (opts.audioBase64 ? 'voice' : 'text');
    if (opts.text) {
      setChatHistory((prev) => [
        ...prev,
        {
          id: `u-${Date.now()}`,
          role: 'citizen',
          text: opts.text!,
          language: lang,
          mode,
          timestamp: new Date().toISOString(),
        },
      ]);
    } else {
      setChatHistory((prev) => [
        ...prev,
        {
          id: `u-${Date.now()}`,
          role: 'citizen',
          text: 'Voice complaint submitted for transcription and analysis.',
          language: lang,
          mode: 'voice',
          timestamp: new Date().toISOString(),
        },
      ]);
    }

    try {
      const res = await submitIntakeDraft({
        text: opts.text,
        audioBase64: opts.audioBase64,
        audioMimeType: opts.audioMimeType,
        preferredLanguage: lang,
        citizenName: opts.name ?? citizenName,
        citizenContact: opts.contact ?? citizenContact,
      });

      setDraft({ ...res.draft, input_mode: mode });
      setInputText('');
      setLastInputWasVoice(false);

      const assistantReply = res.draft.follow_up_question
        ? `Draft ready (${res.draft.category_name} · ${res.draft.taluka}). ${res.draft.follow_up_question}`
        : `Draft extracted for ${res.draft.category_name} (${res.draft.subcategory}) in ${res.draft.taluka}. Please review and confirm before submitting.`;

      setChatHistory((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: assistantReply,
          language: res.draft.language,
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to analyze complaint.';
      setErrorMsg(message);
      setChatHistory((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: `Could not complete intake analysis: ${message}`,
          language: lang,
          timestamp: new Date().toISOString(),
        },
      ]);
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

  const handleStartRecording = async () => {
    setErrorMsg('');
    setVoiceTranscriptNotice('');

    // Prefer live browser speech-to-text so spoken words appear immediately in the input box before analysis
    const SpeechRecCtor = getSpeechRecognitionCtor();
    if (SpeechRecCtor) {
      try {
        const recognition = new SpeechRecCtor();
        recognition.lang = speechLocale(preferredLanguage);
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
            setErrorMsg('Microphone permission was denied. Allow microphone access or type your complaint.');
          } else if (code !== 'no-speech' && code !== 'aborted') {
            setErrorMsg(`Live speech recognition stopped (${code}). You can type or edit the text directly.`);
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
            setVoiceTranscriptNotice('Voice captured in text above. Review or edit any word, then click Extract Draft.');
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
        // Fall through to MediaRecorder + server transcription fallback
      }
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErrorMsg('Audio recording is not supported in this browser. Please type your complaint instead.');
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
        stream.getTracks().forEach((t) => t.stop());
        stopTimer();
        setRecording(false);
        setVoiceMode(null);
        setRecordSeconds(0);

        const mimeType = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mimeType });
        if (blob.size < 400) {
          setErrorMsg('Recording was too short. Please record a brief voice complaint.');
          return;
        }
        setTranscribing(true);
        setVoiceTranscriptNotice('Converting your voice note to text so you can review it before analyzing…');
        const reader = new FileReader();
        reader.onloadend = () => {
          const dataUrl = String(reader.result ?? '');
          const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
          void transcribeVoiceNote({
            audioBase64: base64,
            audioMimeType: mimeType.split(';')[0],
            preferredLanguage,
          })
            .then((res) => {
              setInputText((prev) =>
                [prev.trim(), res.transcript.trim()].filter(Boolean).join(' '),
              );
              setPreferredLanguage(res.language);
              setLastInputWasVoice(true);
              setVoiceTranscriptNotice(
                'Voice converted to text above. Review or edit any word, then click Extract Draft.',
              );
            })
            .catch((err) => {
              setVoiceTranscriptNotice('');
              setErrorMsg(
                err instanceof Error ? err.message : 'Could not transcribe the voice recording.',
              );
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
      setErrorMsg('Microphone permission was denied. Allow microphone access or type your complaint.');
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
    setPreferredLanguage(scenario.language);
    setCitizenName(scenario.citizen_name);
    setCitizenContact(scenario.citizen_contact);
    setInputText(scenario.text);
    void runIntakeAnalysis({
      text: scenario.text,
      lang: scenario.language,
      name: scenario.citizen_name,
      contact: scenario.citizen_contact,
    });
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
      setSubmittedTicket(res.ticket);
      setSubmittedAck(res.ack_message ?? '');
      setSelectedTrackRef(res.ticket.ref_number);
      setDraft(null);
      onStateUpdated(res.ticket, res.trace, res.ack_message);
      setChatHistory((prev) => [
        ...prev,
        {
          id: `c-${Date.now()}`,
          role: 'assistant',
          text:
            res.ack_message ||
            `Submitted as ${res.ticket.ref_number} (${formatStatusLabel(res.ticket.status)}). Routed to ${res.ticket.department_name}.`,
          language: res.ticket.language,
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to confirm and submit ticket.');
    } finally {
      setConfirming(false);
    }
  };

  const handleCitizenConfirmResolution = async () => {
    if (!trackedTicket || trackBusy) return;
    setTrackBusy(true);
    setTrackFeedback('');
    try {
      await submitCitizenAction({
        refNumber: trackedTicket.ref_number,
        action: 'confirm',
      });
      await onRefreshState();
      setTrackFeedback(`Thank you — resolution for ${trackedTicket.ref_number} has been confirmed.`);
    } catch (err) {
      setTrackFeedback(err instanceof Error ? err.message : 'Could not confirm resolution.');
    } finally {
      setTrackBusy(false);
    }
  };

  const handleCitizenDisputeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackedTicket || trackBusy) return;
    if (disputeReason.trim().length < 5) {
      setTrackFeedback('Please enter at least 5 characters describing why the issue is unresolved.');
      return;
    }
    setTrackBusy(true);
    setTrackFeedback('');
    try {
      await submitCitizenAction({
        refNumber: trackedTicket.ref_number,
        action: 'dispute',
        reason: disputeReason.trim(),
      });
      await onRefreshState();
      setDisputeReason('');
      setDisputeOpen(false);
      setTrackFeedback(
        `${trackedTicket.ref_number} reopened automatically as Disputed and escalated for Human Review.`,
      );
    } catch (err) {
      setTrackFeedback(err instanceof Error ? err.message : 'Could not reopen ticket.');
    } finally {
      setTrackBusy(false);
    }
  };

  const selectedCategory = draft
    ? categories.find((c) => c.category_id === draft.category_id)
    : undefined;

  return (
    <div className="space-y-6">
      <section className="space-y-1.5">
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl text-balance">
          File or track a public grievance
        </h1>
        <p className="max-w-2xl text-sm text-slate-600 leading-relaxed">
          Speak or write naturally in English, Hindi, or Marathi. JanSetu extracts a structured draft, checks safety and privacy policy, retrieves historical precedents, and asks for your confirmation before dispatch.
        </p>
      </section>

      {/* Quick Demo Scenario Launchers */}
      <section className="space-y-2.5" aria-label="Demo scenario starters">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-sm font-semibold text-slate-900">Quick demo scenarios</h2>
          <span className="text-xs text-slate-500">Click to run live intake pipeline</span>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {demoScenarios.map((sc) => (
            <button
              key={sc.id}
              type="button"
              onClick={() => handleScenarioClick(sc)}
              disabled={analyzing}
              className="group flex flex-col items-start gap-1 rounded-lg border border-slate-200 bg-white p-3.5 text-left hover:border-blue-700 hover:bg-blue-50/30 disabled:opacity-60 transition-colors"
            >
              <span className="text-sm font-semibold text-slate-900 group-hover:text-blue-900">
                {sc.label}
              </span>
              <span className="text-xs text-slate-500">{sc.subtitle}</span>
              <span className="mt-0.5 text-xs text-slate-600 leading-relaxed">
                {sc.expected_outcome}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Main Split: Conversational Intake + Draft/Receipt Panel */}
      <div className="grid gap-5 lg:grid-cols-12 items-stretch">
        {/* Left: Chat Intake Surface */}
        <section className="lg:col-span-7 flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
            <h2 className="text-sm font-semibold text-slate-900">Conversational Intake</h2>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1" role="group" aria-label="Preferred language">
              {(['en', 'hi', 'mr'] as SupportedLanguage[]).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setPreferredLanguage(lang)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    preferredLanguage === lang
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {lang === 'en' ? 'English' : lang === 'hi' ? 'हिन्दी' : 'मराठी'}
                </button>
              ))}
            </div>
          </div>

          <div className="max-h-[300px] min-h-[168px] flex-1 space-y-3 overflow-y-auto px-5 py-4">
            {chatHistory.map((entry) => (
              <div
                key={entry.id}
                className={`flex flex-col ${entry.role === 'citizen' ? 'items-end' : 'items-start'}`}
              >
                <div className="mb-1 flex items-center gap-2 text-xs text-slate-500">
                  <span>{entry.role === 'citizen' ? 'You' : 'JanSetu Intake'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{languageLabel(entry.language).split(' ')[0]}</span>
                  {entry.mode === 'voice' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Voice</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{formatTimestamp(entry.timestamp)}</span>
                </div>
                <div
                  className={`max-w-[88%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                    entry.role === 'citizen'
                      ? 'bg-blue-900 text-white'
                      : 'bg-slate-100 text-slate-800'
                  }`}
                >
                  {entry.text}
                </div>
              </div>
            ))}

            {analyzing && (
              <div className="flex flex-col items-start">
                <div className="mb-1 text-xs text-slate-500">JanSetu Intake</div>
                <div className="rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-600">
                  Extracting structured grievance details and checking policy flags…
                </div>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="mx-5 mb-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800" role="alert">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmitText} className="border-t border-slate-200 p-4 space-y-3 bg-slate-50/60">
            <div className="grid gap-2.5 sm:grid-cols-2">
              <div>
                <label htmlFor="citizen-name" className="sr-only">Your name (optional)</label>
                <input
                  id="citizen-name"
                  type="text"
                  value={citizenName}
                  onChange={(e) => setCitizenName(e.target.value)}
                  placeholder="Your name (optional, masked if sensitive)"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-100"
                />
              </div>
              <div>
                <label htmlFor="citizen-contact" className="sr-only">Phone or email (optional)</label>
                <input
                  id="citizen-contact"
                  type="text"
                  value={citizenContact}
                  onChange={(e) => setCitizenContact(e.target.value)}
                  placeholder="Mobile / email for status alerts"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-100"
                />
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label htmlFor="complaint-input" className="text-xs font-medium text-slate-600">
                  {recording && voiceMode === 'live'
                    ? 'Listening — live voice transcript (editable after stopping)'
                    : 'Complaint text (type or speak)'}
                </label>
                {inputText && !recording && !transcribing && (
                  <button
                    type="button"
                    onClick={() => {
                      setInputText('');
                      setLastInputWasVoice(false);
                      setVoiceTranscriptNotice('');
                    }}
                    className="text-xs text-slate-500 hover:text-slate-800"
                  >
                    Clear
                  </button>
                )}
              </div>
              <textarea
                id="complaint-input"
                rows={3}
                value={inputText}
                onChange={(e) => {
                  setInputText(e.target.value);
                  if (lastInputWasVoice && !e.target.value.trim()) {
                    setLastInputWasVoice(false);
                  }
                }}
                placeholder={
                  preferredLanguage === 'mr'
                    ? 'तुमची तक्रार येथे लिहा किंवा माइक बटणावर क्लिक करून बोला...'
                    : preferredLanguage === 'hi'
                      ? 'अपनी शिकायत यहाँ लिखें या माइक दबाकर बोलें...'
                      : 'Describe the issue, landmark, and taluka in English, Hindi, or Marathi…'
                }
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
                      ? 'Speaking? Words appear live above. Click Stop when done to review before analyzing.'
                      : 'Recording voice note… click Stop when done to convert speech to text before analyzing.'
                    : voiceTranscriptNotice}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              {!recording ? (
                <button
                  type="button"
                  onClick={handleStartRecording}
                  disabled={analyzing || transcribing}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  <Mic className="h-3.5 w-3.5 text-blue-800" aria-hidden="true" />
                  <span>{transcribing ? 'Transcribing…' : 'Speak (Voice to Text)'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStopRecording}
                  className="inline-flex items-center gap-2 rounded-lg bg-red-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-red-800 transition-colors whitespace-nowrap tabular-nums"
                >
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  <span>
                    {voiceMode === 'live'
                      ? `Stop Speaking (${recordSeconds}s)`
                      : `Stop & Transcribe (${recordSeconds}s)`}
                  </span>
                </button>
              )}

              <button
                type="submit"
                disabled={analyzing || transcribing || recording || !inputText.trim()}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{analyzing ? 'Analyzing…' : 'Extract Draft'}</span>
              </button>
            </div>
          </form>
        </section>

        {/* Right: Structured Draft Confirmation or Submission Receipt */}
        <section className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-5">
          {draft ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Review & Confirm Draft</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Edit any field before final submission · AI confidence{' '}
                    <span className="font-mono tabular-nums font-medium text-slate-700">
                      {Math.round(draft.confidence * 100)}%
                    </span>
                  </p>
                </div>
                <span className="text-xs font-mono text-slate-500 tabular-nums">{draft.draft_id}</span>
              </div>

              {(selectedCategory?.is_sensitive || selectedCategory?.identity_hidden) && (
                <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
                  <div className="space-y-0.5">
                    <div className="font-semibold">Sensitive Policy Safeguard Active</div>
                    <p className="text-red-800">
                      Your identity will be masked and this case will be routed strictly to Human Officer Review (never auto-closed).
                    </p>
                  </div>
                </div>
              )}

              <div className="space-y-3 text-sm">
                <div>
                  <label htmlFor="draft-category" className="block text-xs font-medium text-slate-600 mb-1">
                    Category
                  </label>
                  <select
                    id="draft-category"
                    value={draft.category_id}
                    onChange={(e) => {
                      const cat = categories.find((c) => c.category_id === e.target.value);
                      if (cat) {
                        setDraft({
                          ...draft,
                          category_id: cat.category_id,
                          category_name: cat.category_name,
                          subcategory: cat.subcategory,
                        });
                      }
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-700 focus:outline-none"
                  >
                    {categories.map((cat) => (
                      <option key={cat.category_id} value={cat.category_id}>
                        {cat.category_id} — {cat.category_name}: {cat.subcategory}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="draft-taluka" className="block text-xs font-medium text-slate-600 mb-1">
                      Taluka
                    </label>
                    <select
                      id="draft-taluka"
                      value={draft.taluka}
                      onChange={(e) => setDraft({ ...draft, taluka: e.target.value })}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-700 focus:outline-none"
                    >
                      {talukas.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="draft-urgency" className="block text-xs font-medium text-slate-600 mb-1">
                      Urgency
                    </label>
                    <select
                      id="draft-urgency"
                      value={draft.urgency}
                      onChange={(e) =>
                        setDraft({ ...draft, urgency: e.target.value as DraftComplaint['urgency'] })
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-700 focus:outline-none"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="critical">Critical</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="draft-locality" className="block text-xs font-medium text-slate-600 mb-1">
                    Landmark / Ward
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
                    Structured Description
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
                    <span className="font-semibold">Optional missing details:</span>{' '}
                    {draft.missing_details.join(', ')}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={handleConfirmSubmit}
                  disabled={confirming}
                  className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-blue-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>{confirming ? 'Submitting Pipeline…' : 'Confirm & Submit Grievance'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  disabled={confirming}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                >
                  Discard
                </button>
              </div>
            </div>
          ) : submittedTicket ? (
            <div className="space-y-4">
              <div className="border-b border-slate-100 pb-3">
                <div className="text-xs font-medium text-emerald-700">Submission Registered</div>
                <h2 className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                  {submittedTicket.ref_number}
                </h2>
                <div className="mt-1 text-xs text-slate-500">
                  <span className={`font-semibold ${statusTextColor(submittedTicket.status)}`}>
                    {formatStatusLabel(submittedTicket.status)}
                  </span>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  <span>{submittedTicket.department_name}</span>
                </div>
              </div>

              {submittedAck && (
                <p className="text-sm text-slate-700 leading-relaxed bg-slate-50 rounded-lg px-3.5 py-3 border border-slate-200">
                  {submittedAck}
                </p>
              )}

              <dl className="divide-y divide-slate-100 text-xs">
                <div className="flex justify-between gap-4 py-2">
                  <dt className="text-slate-500">Citizen Display</dt>
                  <dd className="font-medium text-slate-900 text-right">{submittedTicket.citizen_display_name}</dd>
                </div>
                <div className="flex justify-between gap-4 py-2">
                  <dt className="text-slate-500">Policy Decision</dt>
                  <dd className="font-medium text-slate-900 text-right">
                    {submittedTicket.policy_gate.action.replace(/_/g, ' ')}
                  </dd>
                </div>
                <div className="flex justify-between gap-4 py-2">
                  <dt className="text-slate-500">Root Incident Cluster</dt>
                  <dd className="font-mono text-slate-900 text-right tabular-nums">
                    {submittedTicket.root_incident_id ?? 'Unique incident'}
                  </dd>
                </div>
                <div className="flex justify-between gap-4 py-2">
                  <dt className="text-slate-500">SLA Outlook</dt>
                  <dd className={`font-semibold text-right ${slaRiskTextColor(submittedTicket.sla_prediction.risk_level)}`}>
                    {slaRiskLabel(submittedTicket.sla_prediction.risk_level)} · {submittedTicket.sla_prediction.sla_days}d target
                  </dd>
                </div>
                <div className="flex justify-between gap-4 py-2">
                  <dt className="text-slate-500">RAG Evidence Matched</dt>
                  <dd className="font-mono text-slate-900 text-right tabular-nums">
                    {submittedTicket.rag_evidence.length} past cases
                  </dd>
                </div>
              </dl>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onOpenTrace(submittedTicket.trace_id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800 transition-colors whitespace-nowrap"
                >
                  <span>Inspect Pipeline Trace</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenTicketInQueue(submittedTicket.ref_number)}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                >
                  View in Officer Queue
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3 py-6 text-sm text-slate-600">
              <h2 className="text-sm font-semibold text-slate-900">Draft Review Panel</h2>
              <p className="text-xs leading-relaxed text-slate-500">
                Submit a text or voice complaint on the left—or click any quick demo scenario above. Nothing is filed until you verify the extracted category, location, and safety flags.
              </p>
              <div className="border-t border-slate-100 pt-4 space-y-2 text-xs text-slate-600">
                <div className="font-medium text-slate-800">Built-in Citizen Safeguards</div>
                <p>1. Zero silent drops — every duplicate still keeps a unique reference number.</p>
                <p>2. Sensitive or bribery complaints automatically hide your identity and require human review.</p>
                <p>3. You can dispute any resolved ticket below to reopen it instantly.</p>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Citizen Ticket Lookup + Confirm / Dispute Loop */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Track Grievance & Dispute Resolution</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Select a reference number to check status, confirm closure, or dispute to automatically reopen for human review.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <label htmlFor="ticket-lookup" className="sr-only">Search by reference number or taluka</label>
            <input
              id="ticket-lookup"
              type="text"
              value={lookupQuery}
              onChange={(e) => setLookupQuery(e.target.value)}
              placeholder="Search GRV-2026-… or taluka"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-700 focus:outline-none"
            />
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-5 space-y-1.5">
            {matchingTickets.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">No matching grievance reference numbers found.</p>
            ) : (
              matchingTickets.map((t) => {
                const active = trackedTicket?.ref_number === t.ref_number;
                return (
                  <button
                    key={t.ref_number}
                    type="button"
                    onClick={() => {
                      setSelectedTrackRef(t.ref_number);
                      setDisputeOpen(false);
                      setTrackFeedback('');
                    }}
                    className={`flex w-full flex-col items-start rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                      active
                        ? 'border-blue-700 bg-blue-50/40'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {t.ref_number}
                      </span>
                      <span className={`font-medium ${statusTextColor(t.status)}`}>
                        {formatStatusLabel(t.status)}
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 truncate w-full">
                      {t.subcategory} · {t.taluka}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="lg:col-span-7">
            {trackedTicket ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {trackedTicket.ref_number}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-semibold ${statusTextColor(trackedTicket.status)}`}>
                        {formatStatusLabel(trackedTicket.status)}
                      </span>
                      {trackedTicket.is_sensitive && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-red-700">Protected</span>
                        </>
                      )}
                    </div>
                    <h3 className="mt-1 text-base font-semibold text-slate-900">
                      {trackedTicket.subcategory} — {trackedTicket.taluka}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenTrace(trackedTicket.trace_id)}
                    className="text-xs font-medium text-blue-800 hover:underline whitespace-nowrap"
                  >
                    View Trace
                  </button>
                </div>

                <p className="text-sm text-slate-700 leading-relaxed">{trackedTicket.description}</p>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                  <span>{trackedTicket.department_name}</span>
                  <span aria-hidden="true">·</span>
                  <span>Citizen: {trackedTicket.citizen_display_name}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">Filed {formatTimestamp(trackedTicket.created_at)}</span>
                  {trackedTicket.root_incident_id && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-slate-700 tabular-nums">
                        Cluster {trackedTicket.root_incident_id}
                      </span>
                    </>
                  )}
                </div>

                {trackedTicket.resolution_note && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                    <span className="font-semibold text-slate-900">Resolution Note:</span>{' '}
                    {trackedTicket.resolution_note}
                  </div>
                )}

                {trackedTicket.dispute_reason && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900">
                    <span className="font-semibold">Dispute Logged (reopened):</span>{' '}
                    {trackedTicket.dispute_reason}
                  </div>
                )}

                {(trackedTicket.status === 'resolved' || trackedTicket.status === 'auto_resolved') && (
                  <div className="space-y-3 pt-1">
                    {trackedTicket.citizen_confirmed ? (
                      <div className="text-xs font-medium text-emerald-700">
                        You confirmed this resolution is satisfactory.
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={handleCitizenConfirmResolution}
                          disabled={trackBusy}
                          className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 transition-colors whitespace-nowrap"
                        >
                          Confirm Resolution
                        </button>
                        <button
                          type="button"
                          onClick={() => setDisputeOpen((v) => !v)}
                          disabled={trackBusy}
                          className="rounded-lg border border-red-200 bg-white px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60 transition-colors whitespace-nowrap"
                        >
                          Dispute & Reopen
                        </button>
                      </div>
                    )}

                    {disputeOpen && (
                      <form onSubmit={handleCitizenDisputeSubmit} className="space-y-2.5 pt-2">
                        <label htmlFor="dispute-reason" className="block text-xs font-medium text-slate-700">
                          Why are you disputing this resolution?
                        </label>
                        <textarea
                          id="dispute-reason"
                          rows={2}
                          value={disputeReason}
                          onChange={(e) => setDisputeReason(e.target.value)}
                          placeholder="e.g., Streetlight pole #12 is still dark tonight after repair claim."
                          className="w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-red-600 focus:outline-none"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="submit"
                            disabled={trackBusy}
                            className="rounded-lg bg-red-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-60 transition-colors whitespace-nowrap"
                          >
                            {trackBusy ? 'Reopening…' : 'Submit Dispute & Reopen'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDisputeOpen(false)}
                            className="rounded-lg px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 whitespace-nowrap"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}

                {trackFeedback && (
                  <p className="text-xs font-medium text-blue-900" role="status">
                    {trackFeedback}
                  </p>
                )}
              </div>
            ) : (
              <div className="text-xs text-slate-500 py-8">Select a grievance reference to inspect status.</div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
