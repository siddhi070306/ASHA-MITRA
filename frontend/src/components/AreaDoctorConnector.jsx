import { useState, useEffect, useRef } from 'react';
import { Stethoscope, MapPin, Link2, CheckCircle2, Loader2, Search, X } from 'lucide-react';
import { API_BASE_URL } from '../config';

/**
 * Shared Area Doctor Connector Picker used during ASHA registration and on the ASHA Dashboard.
 * Supports linking via a Doctor's Connector Code (or URL ?connector=...) or selecting a nearby Doctor.
 */
export default function AreaDoctorConnector({
  selectedDoctorId = '',
  doctorCode = '',
  onSelectDoctor,
  locationQuery = '',
  coords = null,
  compact = false
}) {
  const [codeInput, setCodeInput] = useState(doctorCode || '');
  const [searchFilter, setSearchFilter] = useState('');
  const [doctors, setDoctors] = useState([]);
  const [loadingDoctors, setLoadingDoctors] = useState(false);
  const [matchedByCode, setMatchedByCode] = useState(null);
  const [codeLookupLoading, setCodeLookupLoading] = useState(false);
  const [codeLookupError, setCodeLookupError] = useState('');

  const onSelectDoctorRef = useRef(onSelectDoctor);
  useEffect(() => {
    onSelectDoctorRef.current = onSelectDoctor;
  }, [onSelectDoctor]);

  // Lookup exact Doctor whenever codeInput looks like a connector code
  useEffect(() => {
    const cleanCode = codeInput.trim().toUpperCase();
    if (!cleanCode || cleanCode.length < 4) {
      return;
    }

    let active = true;
    const timer = setTimeout(async () => {
      if (!active) return;
      setCodeLookupLoading(true);
      setCodeLookupError('');
      try {
        const res = await fetch(
          `${API_BASE_URL}/api/doctors/nearby?code=${encodeURIComponent(cleanCode)}`
        );
        const data = await res.json().catch(() => ({}));
        if (!active) return;
        if (res.ok && Array.isArray(data.doctors) && data.doctors.length > 0) {
          const doc = data.doctors[0];
          setMatchedByCode(doc);
          setCodeLookupError('');
          onSelectDoctorRef.current?.({
            assignedDoctorId: doc.id,
            doctorCode: doc.areaCode,
            doctor: doc
          });
        } else {
          setMatchedByCode(null);
          setCodeLookupError('No registered Doctor found with this code.');
        }
      } catch {
        if (active) setCodeLookupError('Unable to verify connector code right now.');
      } finally {
        if (active) setCodeLookupLoading(false);
      }
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [codeInput]);

  // Fetch nearby / matching area doctors whenever coordinates or search query change
  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      if (!active) return;
      setLoadingDoctors(true);
      try {
        const params = new URLSearchParams();
        const q = (searchFilter || locationQuery || '').trim();
        if (q) params.set('q', q);
        if (coords?.latitude && coords?.longitude) {
          params.set('lat', String(coords.latitude));
          params.set('lng', String(coords.longitude));
        }
        const res = await fetch(`${API_BASE_URL}/api/doctors/nearby?${params.toString()}`);
        const data = await res.json().catch(() => ({}));
        if (active && res.ok && Array.isArray(data.doctors)) {
          setDoctors(data.doctors);
        }
      } catch {
        if (active) setDoctors([]);
      } finally {
        if (active) setLoadingDoctors(false);
      }
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [locationQuery, searchFilter, coords?.latitude, coords?.longitude]);

  const handlePickDoctor = (doc) => {
    setCodeInput(doc.areaCode || '');
    setMatchedByCode(doc);
    setCodeLookupError('');
    onSelectDoctor({
      assignedDoctorId: doc.id,
      doctorCode: doc.areaCode || '',
      doctor: doc
    });
  };

  const handleClearSelection = () => {
    setCodeInput('');
    setMatchedByCode(null);
    setCodeLookupError('');
    onSelectDoctor({ assignedDoctorId: '', doctorCode: '', doctor: null });
  };

  const activeDoctor =
    matchedByCode || doctors.find((d) => d.id === selectedDoctorId) || null;

  return (
    <div className={`rounded-2xl border border-slate-200 bg-slate-50/70 ${compact ? 'p-3.5' : 'p-4'} space-y-3`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link2 className="w-4 h-4 text-[#E07A5F] shrink-0" />
          <span className="text-xs font-bold tracking-wider uppercase text-[#0A2540]">
            Area Doctor Connector
          </span>
        </div>
        {activeDoctor && (
          <button
            type="button"
            onClick={handleClearSelection}
            className="text-[11px] font-bold text-slate-400 hover:text-red-500 flex items-center gap-0.5 bg-transparent border-none cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            Clear
          </button>
        )}
      </div>

      {/* Connector Code Input */}
      <div>
        <label className="text-[11px] font-semibold text-slate-500 block mb-1">
          Enter Doctor Connector Code (or pick a nearby doctor below)
        </label>
        <div className="relative">
          <Stethoscope className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
          <input
            type="text"
            value={codeInput}
            onChange={(e) => {
              const val = e.target.value.toUpperCase();
              setCodeInput(val);
              if (val.trim().length < 4) {
                setMatchedByCode(null);
                setCodeLookupError('');
              }
              if (!val.trim()) {
                onSelectDoctor({ assignedDoctorId: '', doctorCode: '', doctor: null });
              }
            }}
            placeholder="e.g. DR-7X4K2"
            className="w-full min-h-[42px] pl-10 pr-9 rounded-xl border border-slate-200 bg-white text-xs font-bold uppercase tracking-wider text-[#0A2540] focus:border-[#E07A5F] focus:outline-none placeholder:normal-case placeholder:tracking-normal placeholder:font-medium placeholder:text-slate-300"
          />
          {codeLookupLoading && (
            <Loader2 className="w-4 h-4 animate-spin text-[#E07A5F] absolute right-3 top-1/2 -translate-y-1/2" />
          )}
        </div>

        {codeLookupError && (
          <p className="mt-1 text-[11px] font-medium text-amber-600">{codeLookupError}</p>
        )}
      </div>

      {/* Verified / Selected Doctor Banner */}
      {activeDoctor && (
        <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-extrabold text-emerald-900 truncate">
                {activeDoctor.name}
              </div>
              <div className="text-[11px] text-emerald-700 font-medium truncate">
                {activeDoctor.location} · Code: {activeDoctor.areaCode}
              </div>
            </div>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-black uppercase shrink-0">
            Linked
          </span>
        </div>
      )}

      {/* Nearby / Area Doctor Suggestions */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Doctors in Your Region
          </span>
          <div className="relative w-36">
            <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              placeholder="Filter area/name"
              className="w-full pl-7 pr-2 py-1 text-[11px] rounded-lg border border-slate-200 bg-white text-slate-700 focus:outline-none focus:border-[#E07A5F]"
            />
          </div>
        </div>

        {loadingDoctors ? (
          <div className="py-3 text-center text-xs text-slate-400 flex items-center justify-center gap-1.5">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E07A5F]" />
            Finding nearby doctors...
          </div>
        ) : doctors.length === 0 ? (
          <p className="text-[11px] text-slate-500 bg-white border border-dashed border-slate-200 rounded-xl p-2.5 text-center">
            No registered doctors found for this area yet. You can continue and link your Area Doctor later from your dashboard.
          </p>
        ) : (
          <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
            {doctors.map((doc) => {
              const isSelected =
                selectedDoctorId === doc.id ||
                (codeInput.trim().toUpperCase() && codeInput.trim().toUpperCase() === doc.areaCode);
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => handlePickDoctor(doc)}
                  className={`w-full text-left p-2.5 rounded-xl border transition-all flex items-center justify-between gap-2 cursor-pointer ${
                    isSelected
                      ? 'bg-emerald-50 border-emerald-400 ring-1 ring-emerald-300'
                      : 'bg-white border-slate-200 hover:border-[#E07A5F]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#0A2540] truncate">{doc.name}</div>
                    <div className="text-[11px] text-slate-500 flex items-center gap-1 truncate">
                      <MapPin className="w-3 h-3 text-[#E07A5F] shrink-0" />
                      <span className="truncate">{doc.location}</span>
                      {doc.distanceKm !== null && doc.distanceKm !== undefined && (
                        <span className="text-slate-400 shrink-0">· {doc.distanceKm} km</span>
                      )}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-[#0A2540] font-mono text-[10px] font-bold shrink-0">
                    {doc.areaCode}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
