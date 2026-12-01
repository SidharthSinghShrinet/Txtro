import React, { useState, useEffect } from 'react';
import { BellOff, Clock, Calendar, Infinity as InfinityIcon, X } from 'lucide-react';

const DURATION_OPTIONS = [
  { id: '8h', label: '8 Hours', description: 'Silence alerts for 8 hours', icon: Clock },
  { id: '1w', label: '1 Week', description: 'Silence alerts for 7 days', icon: Calendar },
  { id: 'always', label: 'Always', description: 'Stay muted until you turn it off', icon: InfinityIcon },
  { id: 'custom', label: 'Custom Date & Time', description: 'Pick an exact date and time', icon: Calendar },
];

const getDefaultCustomDateTime = () => {
  const date = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const getMinDateTime = () => {
  const date = new Date(Date.now() + 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const MuteDurationModal = ({
  isOpen = false,
  contact = null,
  onClose = () => { },
  onConfirmMute = () => { },
}) => {
  const [selectedDuration, setSelectedDuration] = useState('8h');
  const [customDateTime, setCustomDateTime] = useState(getDefaultCustomDateTime);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (isOpen) {
      setSelectedDuration('8h');
      setCustomDateTime(getDefaultCustomDateTime());
      setErrorMsg('');
    }
  }, [isOpen, contact?._id]);

  if (!isOpen || !contact) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    if (selectedDuration === 'custom') {
      const parsed = new Date(customDateTime);
      if (!customDateTime || Number.isNaN(parsed.getTime()) || parsed <= new Date()) {
        setErrorMsg('Please select a valid future date and time.');
        return;
      }
      onConfirmMute(contact._id, {
        duration: 'custom',
        mutedUntil: parsed.toISOString(),
      });
      onClose();
      return;
    }

    onConfirmMute(contact._id, { duration: selectedDuration });
    onClose();
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <BellOff size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                Mute notifications
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {contact.fullname}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* Options Form */}
        <form onSubmit={handleSubmit} className="p-4 space-y-2.5">
          {DURATION_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const isSelected = selectedDuration === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setSelectedDuration(opt.id);
                  setErrorMsg('');
                }}
                className={`w-full p-3 rounded-xl border text-left flex items-center gap-3 transition-all cursor-pointer ${isSelected
                  ? 'bg-indigo-50/90 dark:bg-indigo-500/15 border-indigo-400 dark:border-indigo-500/50 text-indigo-950 dark:text-white'
                  : 'bg-slate-50/60 dark:bg-slate-800/40 border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                  }`}
              >
                <div
                  className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${isSelected
                    ? 'border-indigo-600 dark:border-indigo-400'
                    : 'border-slate-300 dark:border-slate-600'
                    }`}
                >
                  {isSelected && (
                    <span className="w-2 h-2 rounded-full bg-indigo-600 dark:bg-indigo-400" />
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold">{opt.label}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{opt.description}</p>
                </div>

                <Icon
                  size={15}
                  className={isSelected ? 'text-indigo-600 dark:text-indigo-400 shrink-0' : 'text-slate-400 shrink-0'}
                />
              </button>
            );
          })}

          {selectedDuration === 'custom' && (
            <div className="pt-1">
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Mute until
              </label>
              <input
                type="datetime-local"
                value={customDateTime}
                min={getMinDateTime()}
                onChange={(e) => {
                  setCustomDateTime(e.target.value);
                  setErrorMsg('');
                }}
                className="w-full px-3 py-2 text-xs rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 outline-none focus:border-indigo-500"
              />
            </div>
          )}

          {errorMsg && (
            <p className="text-xs text-rose-500 font-medium px-1">{errorMsg}</p>
          )}

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm shadow-indigo-600/30 transition-colors cursor-pointer"
            >
              Mute Chat
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default MuteDurationModal;
