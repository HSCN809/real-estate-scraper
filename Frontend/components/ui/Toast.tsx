'use client';

import { createContext, useContext, useState, useCallback, useEffect, useRef, ReactNode } from 'react';
import { AlertCircle, Check, X } from 'lucide-react';

type ToastType = 'success' | 'error';

interface Toast {
    id: number;
    type: ToastType;
    message: string;
    description?: string;
}

interface ToastContextType {
    success: (message: string, description?: string) => void;
    error: (message: string, description?: string) => void;
}

const ToastContext = createContext<ToastContextType | undefined>(undefined);

const DURATION: Record<ToastType, number> = { success: 4000, error: 7000 };
const MAX_VISIBLE = 3;

let toastId = 0;

function ToastItem({ toast, onClose }: { toast: Toast; onClose: (id: number) => void }) {
    const [hovered, setHovered] = useState(false);
    const [focused, setFocused] = useState(false);
    const paused = hovered || focused;
    const remaining = useRef(DURATION[toast.type]);

    // Duraklatılınca kalan süre saklanır; temizlik kapatma ve unmount'ta zamanlayıcıyı da iptal eder.
    useEffect(() => {
        if (paused) return;
        const start = Date.now();
        const timer = setTimeout(() => onClose(toast.id), remaining.current);
        return () => {
            clearTimeout(timer);
            remaining.current -= Date.now() - start;
        };
    }, [paused, onClose, toast.id]);

    const isError = toast.type === 'error';

    return (
        <div
            role={isError ? 'alert' : 'status'}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            onFocus={() => setFocused(true)}
            onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
            }}
            className="pointer-events-auto relative grid grid-cols-[44px_1fr_40px] border-2 border-ink bg-white font-imar text-ink motion-safe:animate-toast-in"
        >
            <div className={`flex items-start justify-center border-r-2 border-ink pt-3 ${isError ? 'bg-danger text-white' : 'bg-konut text-ink'}`}>
                {isError ? <AlertCircle className="h-5 w-5" aria-hidden="true" /> : <Check className="h-5 w-5" strokeWidth={3} aria-hidden="true" />}
            </div>
            <div className="min-w-0 px-3.5 pb-3.5 pt-2.5">
                <p className="break-words text-[15px] font-bold">{toast.message}</p>
                {toast.description && <p className="mt-0.5 break-words text-sm text-ink-2">{toast.description}</p>}
            </div>
            <button
                type="button"
                aria-label="Bildirimi kapat"
                onClick={() => onClose(toast.id)}
                className="flex items-start justify-center border-l-2 border-ink pt-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
            >
                <X className="h-4 w-4" aria-hidden="true" />
            </button>
            {/* Azaltılmış harekette ilerleme çizgisi gizlenir; süre yine işler. */}
            <div className="absolute bottom-0 left-[44px] right-0 h-[3px] bg-rule motion-reduce:hidden" aria-hidden="true">
                <div
                    className="h-full origin-left bg-ink"
                    style={{
                        animation: `toast-bar ${DURATION[toast.type]}ms linear forwards`,
                        animationPlayState: paused ? 'paused' : 'running',
                    }}
                />
            </div>
        </div>
    );
}

export function ToastProvider({ children }: { children: ReactNode }) {
    const [toasts, setToasts] = useState<Toast[]>([]);

    const addToast = useCallback((type: ToastType, message: string, description?: string) => {
        const id = ++toastId;
        setToasts((prev) => [{ id, type, message, description }, ...prev].slice(0, MAX_VISIBLE));
    }, []);

    const removeToast = useCallback((id: number) => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
    }, []);

    const success = useCallback((message: string, description?: string) => addToast('success', message, description), [addToast]);
    const error = useCallback((message: string, description?: string) => addToast('error', message, description), [addToast]);

    return (
        <ToastContext.Provider value={{ success, error }}>
            {children}
            <div
                role="region"
                aria-label="Bildirimler"
                className="pointer-events-none fixed inset-x-4 top-20 z-[9999] flex flex-col gap-3 sm:inset-x-auto sm:right-6 sm:w-[380px]"
            >
                {toasts.map((toast) => (
                    <ToastItem key={toast.id} toast={toast} onClose={removeToast} />
                ))}
            </div>
        </ToastContext.Provider>
    );
}

export function useToast(): ToastContextType {
    const context = useContext(ToastContext);
    if (context === undefined) {
        throw new Error('useToast ToastProvider içinde kullanılmalıdır');
    }
    return context;
}
