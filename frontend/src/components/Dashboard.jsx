import React, { useState } from 'react';
import { Mic, UserPlus, Users, ChevronRight, Home, Activity, Link2, Stethoscope, CheckCircle2, AlertTriangle, Loader2 } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { formatDateTime } from '../utils/dateUtils';
import AreaDoctorConnector from './AreaDoctorConnector';

export default function Dashboard({
  user,
  userCoords,
  onLinkDoctor,
  patientsCount,
  triagesTodayCount,
  redAlertsCount,
  totalTriagesCount,
  triageHistory,
  setCurrentView,
  setTriagePatient,
  setIsTriageModalOpen,
  setSelectedHistoryItem
}) {
  const { t } = useLanguage();
  const [showConnectorEditor, setShowConnectorEditor] = useState(false);
  const [selectedDoctorId, setSelectedDoctorId] = useState(user?.assignedDoctorId || '');
  const [doctorCode, setDoctorCode] = useState(user?.areaCode || '');
  const [savingLink, setSavingLink] = useState(false);

  const handleSaveDoctorLink = async () => {
    if (!onLinkDoctor || (!selectedDoctorId && !doctorCode.trim())) return;
    setSavingLink(true);
    const ok = await onLinkDoctor({
      assignedDoctorId: selectedDoctorId || undefined,
      doctorCode: doctorCode.trim() || undefined
    });
    setSavingLink(false);
    if (ok) {
      setShowConnectorEditor(false);
    }
  };

  return (
    <div className="space-y-6 fade-in-view">
      <h1 className="font-heading text-3xl font-extrabold text-[#0A2540]">{t('namaste')}, {user.name.split(' ')[0]} 🙏</h1>
      {/* Voice Triage Call-to-Action Hero banner */}
      <div className="bg-[#0A2540] text-white rounded-3xl p-6 md:p-8 relative overflow-hidden shadow-xl border border-[#1a3857]">
        {/* Subtle background effects */}
        <div className="absolute inset-0 opacity-[0.05] pointer-events-none" style={{ backgroundImage: 'radial-gradient(circle at center, white 1px, transparent 1px)', backgroundSize: '20px 20px' }}></div>
        <div className="absolute -bottom-10 -right-10 w-64 h-64 rounded-full bg-[#E07A5F]/20 blur-2xl pointer-events-none"></div>

        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div>
            <div className="flex items-center gap-2 px-3 py-1 bg-white/10 rounded-full w-fit text-[10px] font-bold tracking-widest uppercase mb-3">
              <span className="w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse"></span>
              {t('online_sync')}
            </div>
            <h2 className="font-heading text-2xl md:text-3xl font-extrabold mb-2">{t('start_triage_title')}</h2>
            <p className="text-white/70 text-sm md:text-base max-w-lg leading-relaxed">
              {t('start_triage_desc')}
            </p>
          </div>
          <button 
            onClick={() => {
              setTriagePatient(null);
              setIsTriageModalOpen(true);
            }}
            className="px-6 py-4 rounded-2xl bg-[#E07A5F] hover:bg-[#D46A4F] text-white font-bold flex items-center justify-center gap-3 shadow-md hover:-translate-y-0.5 active:translate-y-0 transition-all text-base shrink-0"
          >
            <Mic className="w-5 h-5" />
            {t('start_voice_triage')}
          </button>
        </div>
      </div>

      {/* Area Doctor Connector Card */}
      <div className={`rounded-2xl border p-4 shadow-soft transition-all ${
        user?.assignedDoctorId
          ? 'bg-white border-emerald-200'
          : 'bg-amber-50/90 border-amber-300'
      }`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              user?.assignedDoctorId ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
            }`}>
              {user?.assignedDoctorId ? <CheckCircle2 className="w-5 h-5" /> : <AlertTriangle className="w-5 h-5" />}
            </div>
            <div>
              {user?.assignedDoctorId ? (
                <>
                  <div className="text-[10px] font-black uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
                    <Stethoscope className="w-3.5 h-3.5" />
                    Connected Area Doctor
                  </div>
                  <div className="text-sm font-extrabold text-[#0A2540]">
                    {user.assignedDoctorName || 'Assigned Medical Officer'}
                    {user.assignedDoctorLocation ? (
                      <span className="text-xs font-semibold text-slate-500"> · {user.assignedDoctorLocation}</span>
                    ) : null}
                  </div>
                  {user.areaCode && (
                    <span className="text-[11px] font-mono font-bold text-slate-500">
                      Connector Code: {user.areaCode}
                    </span>
                  )}
                </>
              ) : (
                <>
                  <div className="text-xs font-extrabold text-amber-900 uppercase tracking-wider flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5" />
                    Connect to Your Area Doctor
                  </div>
                  <p className="text-xs text-amber-800 font-medium mt-0.5">
                    Link your account to your local PHC Doctor so your patients and triage requests go directly to them for verification.
                  </p>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setSelectedDoctorId(user?.assignedDoctorId || '');
              setDoctorCode(user?.areaCode || '');
              setShowConnectorEditor(prev => !prev);
            }}
            className={`px-4 py-2 rounded-xl text-xs font-bold shrink-0 transition-colors cursor-pointer ${
              user?.assignedDoctorId
                ? 'bg-slate-100 hover:bg-slate-200 text-[#0A2540]'
                : 'bg-[#0A2540] hover:bg-[#123152] text-white'
            }`}
          >
            {showConnectorEditor ? 'Close' : user?.assignedDoctorId ? 'Change Doctor' : 'Link Area Doctor'}
          </button>
        </div>

        {showConnectorEditor && (
          <div className="mt-4 pt-4 border-t border-slate-200 space-y-3">
            <AreaDoctorConnector
              selectedDoctorId={selectedDoctorId}
              doctorCode={doctorCode}
              onSelectDoctor={({ assignedDoctorId, doctorCode: nextCode }) => {
                setSelectedDoctorId(assignedDoctorId || '');
                setDoctorCode(nextCode || '');
              }}
              locationQuery={user?.location || ''}
              coords={userCoords || user?.coordinates || null}
              compact
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowConnectorEditor(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingLink || (!selectedDoctorId && !doctorCode.trim())}
                onClick={handleSaveDoctorLink}
                className="px-4 py-2 rounded-xl bg-[#E07A5F] hover:bg-[#D46A4F] text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {savingLink && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save Doctor Link
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Dashboard Quick Actions Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div 
          onClick={() => setCurrentView('add-patient')}
          className="bg-white hover:bg-slate-50 border border-slate-200/80 p-5 rounded-2xl shadow-soft cursor-pointer flex items-center gap-4 group transition-all"
        >
          <div className="w-12 h-12 rounded-xl bg-orange-50 text-[#E07A5F] flex items-center justify-center group-hover:scale-105 transition-transform shrink-0">
            <UserPlus className="w-6 h-6" />
          </div>
          <div>
            <h3 className="font-bold text-base text-[#0A2540]">{t('add_patient')}</h3>
            <p className="text-slate-500 text-xs mt-0.5">{t('register_family')}</p>
          </div>
        </div>

        <div 
          onClick={() => setCurrentView('patients')}
          className="bg-white hover:bg-slate-50 border border-slate-200/80 p-5 rounded-2xl shadow-soft cursor-pointer flex items-center gap-4 group transition-all"
        >
          <div className="w-12 h-12 rounded-xl bg-blue-50 text-[#0A2540] flex items-center justify-center group-hover:scale-105 transition-transform shrink-0">
            <Users className="w-6 h-6" />
          </div>
          <div>
            <h3 className="font-bold text-base text-[#0A2540]">{patientsCount} {t('patient_count_label')}</h3>
            <p className="text-slate-500 text-xs mt-0.5">{t('view_patient_list')}</p>
          </div>
        </div>
      </div>

      {/* Three Column Stats Row */}
      <div className="grid grid-cols-3 gap-3 md:gap-4">
        <div className="bg-white border border-slate-200/80 p-4 rounded-2xl shadow-soft text-center md:text-left">
          <span className="text-[10px] md:text-xs font-bold uppercase text-slate-400 tracking-wider block mb-1">{t('triages_today')}</span>
          <span className="text-2xl md:text-3xl font-black text-[#0A2540]">{triagesTodayCount}</span>
        </div>
        <div className="bg-white border border-slate-200/80 p-4 rounded-2xl shadow-soft text-center md:text-left">
          <span className="text-[10px] md:text-xs font-bold uppercase text-slate-400 tracking-wider block mb-1">{t('red_alerts')}</span>
          <span className="text-2xl md:text-3xl font-black text-red-600">{redAlertsCount}</span>
        </div>
        <div className="bg-white border border-slate-200/80 p-4 rounded-2xl shadow-soft text-center md:text-left">
          <span className="text-[10px] md:text-xs font-bold uppercase text-slate-400 tracking-wider block mb-1">{t('total_triages')}</span>
          <span className="text-2xl md:text-3xl font-black text-[#0A2540]">{totalTriagesCount}</span>
        </div>
      </div>

      {/* Doctor Verified Message Alert Banner for ASHA */}
      {triageHistory.some(item => (item.doctorVerificationStatus === 'verified' || item.doctorVerificationStatus === 'modified') && item.doctorMessage) && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-3xl p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-emerald-900">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 animate-ping"></span>
              <h3 className="font-heading font-extrabold text-sm uppercase tracking-wider">{t('doctor_verified_banner')}</h3>
            </div>
            <span className="px-2 py-0.5 bg-emerald-600 text-white rounded text-[10px] font-black uppercase">Message from Doctor</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {triageHistory.filter(item => (item.doctorVerificationStatus === 'verified' || item.doctorVerificationStatus === 'modified') && item.doctorMessage).slice(0, 2).map(item => (
              <div 
                key={item.id || item._id}
                onClick={() => setSelectedHistoryItem(item)}
                className="bg-white border border-emerald-200 rounded-2xl p-4 cursor-pointer hover:border-emerald-400 transition-all shadow-sm space-y-2"
              >
                <div className="flex justify-between items-start">
                  <span className="font-bold text-[#0A2540] text-sm">{item.patientName} ({item.patientDetails})</span>
                  <span className="text-[10px] text-slate-400 font-bold">{formatDateTime(item.createdAt || item.date)}</span>
                </div>
                <p className="text-xs text-slate-600 font-medium">Verified by: <span className="font-bold text-emerald-700">{item.verifiedBy || 'Doctor'}</span></p>
                <div className="bg-emerald-50/70 p-2.5 rounded-xl border border-emerald-100 text-xs text-emerald-900 font-semibold italic">
                  "{item.doctorMessage}"
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent Triages segment */}
      <div className="space-y-3">
        <div className="flex justify-between items-center">
          <h2 className="font-heading font-extrabold text-xl text-[#0A2540]">{t('recent_triages')}</h2>
          <button 
            onClick={() => setCurrentView('history')}
            className="text-sm font-bold text-[#E07A5F] hover:underline flex items-center gap-1"
          >
            {t('view_all')} <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {triageHistory.length === 0 ? (
          <div className="border-2 border-dashed border-slate-200 rounded-3xl p-8 text-center bg-white/50 text-slate-400">
            <p className="text-sm font-medium">{t('no_triages_yet')}</p>
          </div>
        ) : (
          <div className="space-y-3">
            {triageHistory.slice(0, 4).map((item) => {
              const isVerified = item.doctorVerificationStatus === 'verified' || item.doctorVerificationStatus === 'modified';
              const currentUrgency = item.doctorUrgency || item.urgency;

              return (
                <div 
                  key={item.id || item._id}
                  onClick={() => setSelectedHistoryItem(item)}
                  className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between hover:border-[#E07A5F] cursor-pointer transition-all shadow-sm group gap-3"
                >
                  <div className="flex items-center gap-4">
                    <span className={`w-3.5 h-3.5 rounded-full shrink-0 ${
                      currentUrgency === 'Red' 
                        ? 'bg-red-500 ring-4 ring-red-50' 
                        : currentUrgency === 'Yellow'
                        ? 'bg-amber-500 ring-4 ring-amber-50'
                        : 'bg-green-500 ring-4 ring-green-50'
                    }`}></span>
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="font-bold text-[#0A2540] group-hover:text-[#E07A5F] transition-colors">{item.patientName}</h4>
                        <span className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded ${
                          currentUrgency === 'Red' ? 'bg-red-100 text-red-800' : currentUrgency === 'Yellow' ? 'bg-amber-100 text-amber-800' : 'bg-green-100 text-green-800'
                        }`}>
                          {currentUrgency}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">{formatDateTime(item.createdAt || item.date)} · {t('language_spoken_col').split(' ')[0]}: {item.language}</p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-2 border-t sm:border-t-0 pt-2 sm:pt-0 border-slate-100">
                    {/* Doctor Verification Status Indicator */}
                    {isVerified ? (
                      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
                        ✓ Verified by {item.verifiedBy || 'Doctor'}
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg animate-pulse">
                        ⏳ Pending Doctor Verification
                      </span>
                    )}
                    <ChevronRight className="w-5 h-5 text-slate-300" />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
