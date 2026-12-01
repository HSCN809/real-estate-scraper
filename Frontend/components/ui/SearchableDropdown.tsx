'use client';

import { useState, useRef, useEffect } from 'react';
import { ChevronDown } from 'lucide-react';

interface SearchableDropdownProps {
    id: string;
    label: string;
    value: string;
    onChange: (value: string) => void;
    options: string[];
    placeholder?: string;
    icon?: React.ReactNode;
    focusRingColor?: string;
}

export function SearchableDropdown({
    id,
    label,
    value,
    onChange,
    options,
    placeholder = 'Tümü',
}: SearchableDropdownProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [search, setSearch] = useState('');
    const dropdownRef = useRef<HTMLFieldSetElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    const filteredOptions = options.filter((opt) =>
        opt.toLowerCase().includes(search.toLowerCase())
    );

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
                setIsOpen(false);
                setSearch('');
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    useEffect(() => {
        if (isOpen && inputRef.current) {
            inputRef.current.focus();
        }
    }, [isOpen]);

    const handleSelect = (opt: string) => {
        onChange(opt);
        setIsOpen(false);
        setSearch('');
    };

    const displayValue = value === 'all' ? placeholder : value;
    const optionClass = (selected: boolean) =>
        `w-full px-4 py-2 text-left text-[15px] hover:bg-paper-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink ${selected ? 'bg-highlight font-bold' : ''}`;

    return (
        <fieldset
            ref={dropdownRef}
            className={`relative min-w-0 flex flex-col gap-0.5 px-4 py-2.5 ${value === 'all' ? 'bg-white' : 'bg-highlight'}`}
        >
            <label htmlFor={id} className="text-xs font-bold uppercase tracking-[0.04em] text-ink-2">
                {label}
            </label>

            <button
                type="button"
                id={id}
                onClick={() => setIsOpen(!isOpen)}
                className="flex w-full items-center justify-between gap-2 text-left text-base font-bold text-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink"
            >
                <span>{displayValue}</span>
                <ChevronDown className={`h-3 w-3 shrink-0 ${isOpen ? 'rotate-180' : ''}`} strokeWidth={3} aria-hidden="true" />
            </button>

            {isOpen && (
                <div className="absolute left-0 right-0 top-full z-50 border-2 border-ink bg-white">
                    <input
                        ref={inputRef}
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Ara..."
                        className="w-full border-b border-rule px-4 py-2.5 text-[15px] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink"
                    />

                    <div className="max-h-48 overflow-y-auto">
                        <button type="button" onClick={() => handleSelect('all')} className={optionClass(value === 'all')}>
                            {placeholder}
                        </button>

                        {filteredOptions.length > 0 ? (
                            filteredOptions.map((opt) => (
                                <button type="button" key={opt} onClick={() => handleSelect(opt)} className={optionClass(value === opt)}>
                                    {opt}
                                </button>
                            ))
                        ) : (
                            <div className="px-4 py-2 text-center text-[15px] text-ink-2">Sonuç bulunamadı</div>
                        )}
                    </div>
                </div>
            )}
        </fieldset>
    );
}
