import React, { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, MoreHorizontal, Search, Tv, X } from 'lucide-react'
import Navbar from '../../components/Navbar/Navbar'
import PatientSearch from '../../components/PatientSearch/PatientSearch'
import { useTecnicoBox } from '../../hooks/useTecnicoBox'
import { rellamarPacienteBoxApi } from '../../services/boxService'
import BoxControlCard from './components/BoxControlCard/BoxControlCard'
import ActiveBoxesCard from '../../components/ActiveBoxesCard/ActiveBoxesCard'
import PatientInAttentionCard from './components/PatientInAttentionCard/PatientInAttentionCard'
import MultiboxQueueCard from './components/MultiboxQueueCard/MultiboxQueueCard'
import TicketModal from '../../components/TicketModal/TicketModal'
import FloatingToast from '../../components/FloatingToast/FloatingToast'
import './TecnicoBoxScreen.css'

const SECONDARY_PANELS = [
  { id: 'control', label: 'Panel de control de box', icon: Tv },
  { id: 'search', label: 'Búsqueda de paciente', icon: Search },
  { id: 'boxes', label: 'Boxes de atención', icon: Tv }
]

export default function TecnicoBoxScreen() {
  const [desktopLeftTab, setDesktopLeftTab] = useState('boxes')
  const [activeSecondaryPanel, setActiveSecondaryPanel] = useState(null)
  const [isOptionsMenuOpen, setIsOptionsMenuOpen] = useState(false)
  const [ticketToPrint, setTicketToPrint] = useState(null)
  const {
    boxes,
    refreshBoxes,
    refreshTickets,
    currentBoxNumber,
    handleSelectBox,
    currentBoxKey,
    activeBoxData,
    isBoxOutOfService,
    isBoxPaused,
    patientInBox,
    waitingQueue,
    completedStudies,
    feedbackMsg,
    alertToast,
    clearAlertToast,
    isProcessing,
    isCallingNext,
    callingTicketId,
    isFinishing,
    isCancelling,
    isModifyingStudies,
    isChangingStatus,
    matriculaTecnico,
    handleStatusChange,
    handleCallNext,
    handleFinishConsultation,
    handleCancelConsultation,
    handleModifyStudies,
    toggleStudyCheck,
    handleSelectAllStudies,
    handleCallSpecificPatient,
    showNotification,
    subscribeBoxMessages,
    subscribeQueueMessages
  } = useTecnicoBox()

  const [isRecallingPatient, setIsRecallingPatient] = useState(false)
  const [recallCooldownState, setRecallCooldownState] = useState({ ticketId: null, seconds: 0 })
  const [recallErrorState, setRecallErrorState] = useState({ ticketId: null, message: '' })
  const [localRecallState, setLocalRecallState] = useState({ ticketId: null, attempts: null })

  const activePatientTicketId = patientInBox?.id_ticket || patientInBox?.id || null
  const activeBoxId = activeBoxData?.id ?? currentBoxNumber
  const serverRecallAttempts = patientInBox?.intentos_llamado ?? null
  const localRecallAttempts =
    localRecallState.ticketId === activePatientTicketId ? localRecallState.attempts : null
  const recallAttempts = patientInBox
    ? Math.max(
        1,
        Number(
          serverRecallAttempts != null && localRecallAttempts != null
            ? Math.max(Number(serverRecallAttempts), Number(localRecallAttempts))
            : (localRecallAttempts ?? serverRecallAttempts ?? 1)
        )
      )
    : 0
  const recallCooldownSeconds =
    recallCooldownState.ticketId === activePatientTicketId ? recallCooldownState.seconds : 0
  const recallErrorMsg =
    recallErrorState.ticketId === activePatientTicketId ? recallErrorState.message : ''

  useEffect(() => {
    if (recallCooldownSeconds <= 0) return undefined
    const timer = window.setInterval(() => {
      setRecallCooldownState((prev) =>
        prev.ticketId === activePatientTicketId && prev.seconds > 1
          ? { ...prev, seconds: prev.seconds - 1 }
          : { ticketId: activePatientTicketId, seconds: 0 }
      )
    }, 1000)
    return () => window.clearInterval(timer)
  }, [recallCooldownSeconds, activePatientTicketId])

  const handleRecallBoxPatient = useCallback(async () => {
    if (
      !patientInBox ||
      !activePatientTicketId ||
      isBoxOutOfService ||
      isRecallingPatient ||
      recallCooldownSeconds > 0 ||
      recallAttempts >= 3
    ) {
      return
    }

    setIsRecallingPatient(true)
    setRecallErrorState({ ticketId: activePatientTicketId, message: '' })
    try {
      const response = await rellamarPacienteBoxApi(activeBoxId)
      const nextAttempts =
        response?.ticket?.intentos_llamado ??
        response?.intentos_llamado ??
        Math.min(3, recallAttempts + 1)
      setLocalRecallState({ ticketId: activePatientTicketId, attempts: nextAttempts })
      setRecallCooldownState({ ticketId: activePatientTicketId, seconds: 5 })
      await refreshTickets({ immediate: true })
      showNotification(
        response?.mensaje ||
          `Re-llamado ${nextAttempts}/3 enviado para ${patientInBox.num_llamado || patientInBox.num_totem} en ${currentBoxKey}`
      )
    } catch (error) {
      if (error?.status === 429) {
        const retryAfter = Number(error?.data?.retry_after || 5)
        setRecallCooldownState({
          ticketId: activePatientTicketId,
          seconds: Math.max(1, Math.ceil(retryAfter))
        })
      }
      if (error?.data?.intentos_llamado != null) {
        setLocalRecallState({
          ticketId: activePatientTicketId,
          attempts: Number(error.data.intentos_llamado)
        })
      }
      setRecallErrorState({
        ticketId: activePatientTicketId,
        message: error?.message || 'No se pudo volver a llamar al paciente.'
      })
    } finally {
      setIsRecallingPatient(false)
    }
  }, [
    patientInBox,
    activePatientTicketId,
    isBoxOutOfService,
    isRecallingPatient,
    recallCooldownSeconds,
    recallAttempts,
    activeBoxId,
    currentBoxKey,
    refreshTickets,
    showNotification
  ])

  useEffect(() => {
    if (!activeSecondaryPanel && !isOptionsMenuOpen) return undefined

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setActiveSecondaryPanel(null)
        setIsOptionsMenuOpen(false)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [activeSecondaryPanel, isOptionsMenuOpen])

  useEffect(() => {
    if (!activeSecondaryPanel) return undefined

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [activeSecondaryPanel])

  useEffect(() => {
    const closePanelsOnDesktop = () => {
      if (window.innerWidth > 1024) {
        setActiveSecondaryPanel(null)
        setIsOptionsMenuOpen(false)
      }
    }

    window.addEventListener('resize', closePanelsOnDesktop)
    return () => window.removeEventListener('resize', closePanelsOnDesktop)
  }, [])

  const selectedPanel = SECONDARY_PANELS.find(
    (panel) => panel.id === activeSecondaryPanel
  )

  // Suscripción a eventos WS centralizados (sin abrir sockets duplicados)
  useEffect(() => {
    const unsubQueue = subscribeQueueMessages((msg) => {
      const qEvt = msg?.event || msg?.action
      if (['QUEUE_UPDATED', 'TICKET_CREATED', 'NEW_TICKET', 'TICKET_LLAMADO'].includes(qEvt)) {
        refreshBoxes()
        refreshTickets()
      }
    })
    const unsubBox = subscribeBoxMessages((msg) => {
      const bEvt = msg?.event || msg?.action
      if (['BOX_ATTENDING', 'BOX_UPDATED', 'UPDATE_BOX'].includes(bEvt)) {
        refreshBoxes()
        refreshTickets()
      }
    })
    return () => {
      unsubQueue()
      unsubBox()
    }
  }, [subscribeQueueMessages, subscribeBoxMessages, refreshBoxes, refreshTickets])

  return (
    <div className="box-screen">
      <Navbar />

      <main className="box-screen__main">
        <header className="box-screen__header">
          <div className="box-screen__heading">
            <h1 className="box-screen__title">Box de atención</h1>
            <p className="box-screen__subtitle">Cola multibox centralizada y control operativo del box</p>
          </div>
          <div className="box-screen__options">
            <button
              type="button"
              className="box-screen__options-button"
              aria-haspopup="menu"
              aria-expanded={isOptionsMenuOpen}
              aria-controls="box-screen-options-menu"
              onClick={() => {
                setActiveSecondaryPanel(null)
                setIsOptionsMenuOpen((isOpen) => !isOpen)
              }}
            >
              <MoreHorizontal size={18} aria-hidden="true" />
              Más opciones
            </button>
            {isOptionsMenuOpen && (
              <div
                id="box-screen-options-menu"
                className="box-screen__options-menu"
                role="menu"
                aria-label="Otras opciones de Box"
              >
                {SECONDARY_PANELS.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    className="box-screen__options-menu-item"
                    role="menuitem"
                    onClick={() => {
                      setIsOptionsMenuOpen(false)
                      setActiveSecondaryPanel(id)
                    }}
                  >
                    <Icon size={17} aria-hidden="true" />
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </header>

        {feedbackMsg && (
          <div className="box-screen__feedback-banner">
            <CheckCircle2 className="box-screen__feedback-icon" />
            <span>{feedbackMsg}</span>
          </div>
        )}

        <div className="box-screen__grid">
          <section
            className={`box-screen__secondary-panel ${
              activeSecondaryPanel ? 'box-screen__secondary-panel--open' : ''
            }`}
            aria-label="Opciones secundarias de Box"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setActiveSecondaryPanel(null)
            }}
          >
            <div
              className={`box-screen__secondary-dialog ${
                activeSecondaryPanel === 'search'
                  ? 'box-screen__secondary-dialog--search'
                  : ''
              }`}
              role={activeSecondaryPanel ? 'dialog' : undefined}
              aria-modal={activeSecondaryPanel ? 'true' : undefined}
              aria-labelledby={activeSecondaryPanel ? 'box-screen-secondary-title' : undefined}
            >
              <div className="box-screen__secondary-panel-header">
                <h2
                  id="box-screen-secondary-title"
                  className="box-screen__secondary-panel-title"
                >
                  {selectedPanel?.label}
                </h2>
                <button
                  type="button"
                  className="box-screen__secondary-panel-close"
                  onClick={() => setActiveSecondaryPanel(null)}
                  aria-label="Cerrar opciones"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="box-screen__secondary-content">
                <div className="box-screen__left-column">
                  <div
                    className={`box-screen__secondary-item ${
                      activeSecondaryPanel === 'control' ? 'box-screen__secondary-item--active' : ''
                    }`}
                  >
                    <BoxControlCard
                      boxesList={boxes}
                      currentBoxNumber={currentBoxNumber}
                      onSelectBox={handleSelectBox}
                      currentStatus={activeBoxData.estado}
                      onStatusChange={handleStatusChange}
                      disabled={isChangingStatus}
                    />
                  </div>

                  <div
                    className="box-screen__left-tabs"
                    role="tablist"
                    aria-label="Herramientas laterales de Box"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={desktopLeftTab === 'boxes'}
                      className={`box-screen__left-tab-btn ${
                        desktopLeftTab === 'boxes' ? 'box-screen__left-tab-btn--active' : ''
                      }`}
                      onClick={() => setDesktopLeftTab('boxes')}
                      title="Boxes de atención"
                    >
                      <Tv size={14} aria-hidden="true" />
                      <span className="box-screen__left-tab-text">Boxes de atención</span>
                    </button>

                    <button
                      type="button"
                      role="tab"
                      aria-selected={desktopLeftTab === 'search'}
                      className={`box-screen__left-tab-btn ${
                        desktopLeftTab === 'search' ? 'box-screen__left-tab-btn--active' : ''
                      }`}
                      onClick={() => setDesktopLeftTab('search')}
                      title="Buscar paciente"
                    >
                      <Search size={14} aria-hidden="true" />
                      <span className="box-screen__left-tab-text">Buscar paciente</span>
                    </button>
                  </div>

                  <div
                    className={`box-screen__secondary-item ${
                      activeSecondaryPanel === 'boxes' ? 'box-screen__secondary-item--active' : ''
                    } ${
                      desktopLeftTab !== 'boxes' ? 'box-screen__secondary-item--desktop-hidden' : ''
                    }`}
                  >
                    <ActiveBoxesCard
                      canToggleStatus={false}
                      onSelectStaff={null}
                    />
                  </div>

                  <div
                    className={`box-screen__secondary-item ${
                      activeSecondaryPanel === 'search' ? 'box-screen__secondary-item--active' : ''
                    } ${
                      desktopLeftTab !== 'search' ? 'box-screen__secondary-item--desktop-hidden' : ''
                    }`}
                  >
                    <PatientSearch />
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Columna Derecha: Paciente en atención y Cola Multibox Centralizada */}
          <div className="box-screen__right-column">
            <PatientInAttentionCard
              patientInBox={patientInBox}
              currentBoxKey={currentBoxKey}
              matriculaTecnico={matriculaTecnico}
              isProcessing={isProcessing}
              isCallingNext={isCallingNext}
              isRecalling={isRecallingPatient}
              recallAttempts={recallAttempts}
              recallCooldownSeconds={recallCooldownSeconds}
              recallError={recallErrorMsg}
              isFinishing={isFinishing}
              isCancelling={isCancelling}
              isModifyingStudies={isModifyingStudies}
              isBoxOutOfService={isBoxOutOfService}
              isBoxPaused={isBoxPaused}
              completedStudies={completedStudies}
              onToggleStudyCheck={toggleStudyCheck}
              onSelectAllStudies={handleSelectAllStudies}
              onCallNext={handleCallNext}
              onRecallPatient={handleRecallBoxPatient}
              onFinishConsultation={handleFinishConsultation}
              onConsultationFinished={(finishedTicket) => setTicketToPrint(finishedTicket)}
              onCancelConsultation={handleCancelConsultation}
              onModifyStudies={handleModifyStudies}
            />

            <MultiboxQueueCard
              waitingQueue={waitingQueue}
              onCallSpecificPatient={handleCallSpecificPatient}
              isProcessing={isProcessing}
              callingTicketId={callingTicketId}
              hasPatientInBox={Boolean(patientInBox)}
              isBoxOutOfService={isBoxOutOfService}
              isBoxPaused={isBoxPaused}
              currentBoxNumber={currentBoxNumber}
            />
          </div>
        </div>
      </main>
      <FloatingToast
        message={alertToast?.message}
        type={alertToast?.type || 'error'}
        title={alertToast?.title}
        onClose={clearAlertToast}
      />
      {ticketToPrint && (
        <TicketModal
          ticket={ticketToPrint}
          onClose={() => setTicketToPrint(null)}
          title="Comprobante de Retiro de Estudios"
        />
      )}
    </div>
  )
}
