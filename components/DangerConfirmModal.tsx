"use client";

import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { AlertTriangle } from "lucide-react";

type Variant = "warning" | "destructive";

interface DangerConfirmModalProps {
  isOpen: boolean;
  title: string;
  description: string;
  highlight: string;
  highlightItalic?: boolean;
  instructionPrefix?: string;
  instructionSuffix?: string;
  expectedValue: string;
  placeholder?: string;
  caseSensitive?: boolean;
  variant?: Variant;
  confirmText?: string;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

const VARIANT_COLOR: Record<Variant, string> = {
  warning: "#FF9500",
  destructive: "#FF3B30",
};

// §13 Multimodal: haptics fire on the causal event, on Android Chrome only.
function haptic(pattern: number | number[]) {
  if (typeof navigator === "undefined" || !("vibrate" in navigator)) return;
  try { navigator.vibrate(pattern); } catch { /* noop */ }
}

// §12 Materials: solid surfaces under prefers-reduced-transparency
function usePrefersReducedTransparency() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-transparency: reduce)");
    const update = () => setReduced(mq.matches);
    update();
    if (mq.addEventListener) {
      mq.addEventListener("change", update);
      return () => mq.removeEventListener("change", update);
    }
  }, []);
  return reduced;
}

export default function DangerConfirmModal({
  isOpen,
  title,
  description,
  highlight,
  highlightItalic = false,
  instructionPrefix = "Type",
  instructionSuffix = "below to confirm",
  expectedValue,
  placeholder,
  caseSensitive = true,
  variant = "warning",
  confirmText = "Confirm",
  loading = false,
  onConfirm,
  onCancel,
}: DangerConfirmModalProps) {
  const [inputValue, setInputValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const color = VARIANT_COLOR[variant];
  const prefersReducedMotion = useReducedMotion();
  const prefersReducedTransparency = usePrefersReducedTransparency();

  const trimmed = inputValue.trim();
  const isMatch = caseSensitive
    ? trimmed === expectedValue
    : trimmed.toLowerCase() === expectedValue.toLowerCase();

  // Reset state on open
  useEffect(() => {
    if (isOpen) setInputValue("");
  }, [isOpen]);

  // §2 Direct manipulation: focus input on open, restore on close
  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current = (document.activeElement as HTMLElement) || null;

    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
    });

    return () => {
      cancelAnimationFrame(raf);
      previousFocusRef.current?.focus?.();
    };
  }, [isOpen]);

  // Lock background scroll while open
  useEffect(() => {
    if (!isOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [isOpen]);

  // §16 Wayfinding: Escape to cancel
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !loading) {
        haptic(6);
        setInputValue("");
        onCancel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, loading, onCancel]);

  // Focus trap: Tab cycles within dialog
  useEffect(() => {
    if (!isOpen) return;
    const root = dialogRef.current;
    if (!root) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const nodes = root.querySelectorAll<HTMLElement>(
        'input, button:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    root.addEventListener("keydown", onKeyDown);
    return () => root.removeEventListener("keydown", onKeyDown);
  }, [isOpen]);

  const handleCancel = () => {
    if (loading) return;
    haptic(6);
    setInputValue("");
    onCancel();
  };

  const handleConfirm = () => {
    if (loading || !isMatch) return;
    haptic(12);
    onConfirm();
  };

  // §4 Springs: critically damped (no bounce) — alerts should not overshoot.
  // Uses bounce/duration API which maps to Apple's damping/response.
  const dialogMotion = prefersReducedMotion
    ? {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
        transition: { duration: 0.15 },
      }
    : {
        initial: { opacity: 0, scale: 1.08 },
        animate: { opacity: 1, scale: 1 },
        exit: { opacity: 0, scale: 0.96 },
        transition: { type: "spring", bounce: 0, duration: 0.32 },
      };

  const scrimMotion = prefersReducedMotion
    ? {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
        transition: { duration: 0.15 },
      }
    : {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
        transition: { duration: 0.22 },
      };

  // §12 Materials: solid fallback for reduced transparency
  const surfaceStyle = prefersReducedTransparency
    ? { backgroundColor: "#F2F2F7" }
    : {
        backgroundColor: "rgba(242, 242, 247, 0.95)",
        backdropFilter: "blur(20px) saturate(180%)",
      };

  const scrimClass = prefersReducedTransparency
    ? "bg-black/55"
    : "bg-black/40 backdrop-blur-md";

  // §16 Feedback: button clearly signals ready vs. not-ready.
  const buttonColor = isMatch || loading ? color : "#8E8E93";
  const notReady = !isMatch && !loading;

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          {...scrimMotion}
          onClick={handleCancel}
          role="presentation"
          className={`fixed inset-0 z-[99999] flex items-center justify-center p-4 ${scrimClass}`}
        >
          <motion.div
            {...dialogMotion}
            ref={dialogRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="danger-modal-title"
            aria-describedby="danger-modal-desc danger-modal-instruction"
            onClick={(e) => e.stopPropagation()}
            style={surfaceStyle}
            className="w-full max-w-[320px] rounded-[14px] overflow-hidden shadow-[0_24px_48px_-12px_rgba(0,0,0,0.28)] will-change-transform"
          >
            <div className="px-4 pt-5 pb-4 flex flex-col items-center">
              {/* Icon */}
              <div
                className="w-11 h-11 rounded-full flex items-center justify-center mb-3"
                style={{ backgroundColor: `${color}1A` }}
              >
                <AlertTriangle className="w-6 h-6" strokeWidth={2.2} style={{ color }} />
              </div>

              <h3
                id="danger-modal-title"
                className="text-[17px] font-semibold text-black leading-tight tracking-tight text-center"
              >
                {title}
              </h3>

              <p
                id="danger-modal-desc"
                className="text-[13px] text-black/85 leading-snug mt-1.5 text-center"
              >
                {description}
              </p>

              {highlight && (
                <p
                  className={`mt-2.5 px-3 py-2 bg-white rounded-lg text-[13px] text-black text-center break-words w-full ${
                    highlightItalic ? "italic" : ""
                  }`}
                >
                  “{highlight}”
                </p>
              )}

              <p
                id="danger-modal-instruction"
                className="text-[12px] text-[#8E8E93] mt-3 text-center leading-snug"
              >
                {instructionPrefix}{" "}
                <span className="text-[#007AFF] font-mono font-medium break-all">
                  {expectedValue}
                </span>{" "}
                {instructionSuffix}
              </p>

              {/* Input — 16px prevents iOS auto-zoom */}
              <input
                ref={inputRef}
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && isMatch && !loading) {
                    e.preventDefault();
                    handleConfirm();
                  }
                }}
                placeholder={placeholder || expectedValue}
                disabled={loading}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="done"
                aria-label={`Type ${expectedValue} to confirm`}
                aria-describedby="danger-modal-instruction"
                className="mt-3 w-full px-3 py-2.5 bg-white rounded-[10px] text-[16px] font-mono text-black text-center outline-none focus:ring-2 focus:ring-[#007AFF]/40 transition-all disabled:opacity-50"
              />
            </div>

            <div className="h-[0.5px] bg-[#3C3C43]/30" />

            <div className="flex relative">
              <button
                type="button"
                onClick={handleCancel}
                disabled={loading}
                className="flex-1 py-3 text-[17px] text-[#007AFF] active:bg-black/5 transition-colors disabled:opacity-40"
              >
                Cancel
              </button>

              <div className="w-[0.5px] bg-[#3C3C43]/30" />

              <button
                type="button"
                onClick={handleConfirm}
                disabled={loading || !isMatch}
                style={{ color: buttonColor }}
                className={`flex-1 py-3 text-[17px] font-semibold active:bg-black/5 transition-colors flex items-center justify-center gap-2 ${
                  notReady ? "opacity-50" : ""
                }`}
              >
                {loading ? (
                  <>
                    <svg
                      className="w-4 h-4 animate-spin"
                      viewBox="0 0 24 24"
                      fill="none"
                      aria-hidden="true"
                    >
                      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.5" strokeOpacity="0.25" />
                      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
                    </svg>
                    {confirmText}
                  </>
                ) : (
                  confirmText
                )}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}