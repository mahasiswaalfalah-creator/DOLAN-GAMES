import readXlsxFile from 'read-excel-file/browser'
import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import {
  clearAllDatabaseRows,
  deleteClassRow,
  deleteManagedUserRow,
  deleteQuestionRow,
  fetchActiveGameSession,
  fetchRegistrationRequests,
  findRegistrationByEmailAndRole,
  insertClassRow,
  insertManagedUserRow,
  insertQuestionRow,
  insertQuestionRows,
  insertRegistrationRow,
  isSupabaseConfigured,
  loadDatabaseSnapshot,
  saveAdminCredentialRow,
  saveAdminSettingsRow,
  saveGameSessionRow,
  subscribeToRegistrationRequests,
  updateManagedUserActive,
  updateQuestionRow,
  updateRegistrationStatus,
} from './lib/supabase'

type Role = 'teacher' | 'student' | 'board' | 'login' | 'admin'
type Page =
  | 'home'
  | 'questions'
  | 'question-form'
  | 'sessions'
  | 'session-form'
  | 'classes'
  | 'reports'
  | 'settings'
  | 'account-login'
  | 'account-register'
  | 'account-pending'
  | 'admin-auth'
  | 'admin-home'
  | 'admin-users'
  | 'admin-classes'
  | 'admin-content'
  | 'admin-sessions'
  | 'admin-reports'
  | 'admin-settings'
  | 'student-splash'
  | 'student-home'
  | 'join'
  | 'game'
  | 'answer-result'
  | 'practice'
  | 'practice-question'
  | 'practice-result'
  | 'leaderboard'
  | 'student-profile'
  | 'board-game'

type Question = {
  id: number
  subject: string
  chapter: string
  level: string
  difficulty: string
  prompt: string
  options: string[]
  answer: number
}

type QuestionDraft = Omit<Question, 'id'>
type ImportedQuestion = QuestionDraft

type ClassRecord = { name: string; code: string; subject: string }
type ManagedUser = { id: string; name: string; email: string; role: 'Guru' | 'Siswa'; active: boolean }
type AccountRole = 'Guru' | 'Siswa' | 'Administrator'
type RegistrationRequest = {
  id: string
  name: string
  email: string
  school?: string
  role: AccountRole
  status: 'pending' | 'approved' | 'rejected'
  salt: string
  passwordHash: string
  createdAt: string
}
type AdminSettings = { studentJoinEnabled: boolean; pointsPerCorrect: number }
type AdminCredential = { email: string; salt: string; passwordHash: string }

type AppDialogSpec =
  | { kind: 'alert'; title: string; message: string }
  | { kind: 'confirm'; title: string; message: string; confirmLabel: string; danger: boolean; onConfirm: () => void }
  | { kind: 'prompt'; title: string; message: string; label: string; placeholder: string; submitLabel: string; onSubmit: (value: string) => void }
type AppDialogState = AppDialogSpec & { id: number }

const questionStorageKey = 'dolan.questions.v2'
const classStorageKey = 'dolan.classes.v1'
const userStorageKey = 'dolan.users.v1'
const registrationStorageKey = 'dolan.registration-requests.v1'
const adminSettingsStorageKey = 'dolan.admin-settings.v1'
const adminCredentialStorageKey = 'dolan.admin-credential.v1'
const questionLevelOptions = ['C3 · Menerapkan', 'C2 · Memahami', 'C4 · Menganalisis']
const questionDifficultyOptions = ['Sedang', 'Mudah', 'Sulit']

function createEmptyQuestion(): QuestionDraft {
  return {
    prompt: '',
    subject: '',
    chapter: '',
    level: questionLevelOptions[0],
    difficulty: questionDifficultyOptions[0],
    options: ['', '', '', ''],
    answer: 0,
  }
}

function parseCsvRows(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '')
  const firstLine = source.split(/\r\n|\n|\r/, 1)[0] ?? ''
  const delimiters = [',', ';', '\t']
  const delimiter = delimiters.reduce((selected, candidate) =>
    firstLine.split(candidate).length > firstLine.split(selected).length ? candidate : selected,
  )
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]
    if (quoted) {
      if (character === '"') {
        if (source[index + 1] === '"') {
          field += '"'
          index += 1
        } else {
          quoted = false
        }
      } else {
        field += character
      }
      continue
    }

    if (character === '"') {
      if (field.length > 0) throw new Error('Format CSV tidak valid: tanda kutip harus mengawali isi kolom.')
      quoted = true
    } else if (character === delimiter) {
      row.push(field)
      field = ''
    } else if (character === '\n' || character === '\r') {
      row.push(field)
      if (row.some((cell) => cell.trim())) rows.push(row)
      row = []
      field = ''
      if (character === '\r' && source[index + 1] === '\n') index += 1
    } else {
      field += character
    }
  }

  if (quoted) throw new Error('Format CSV tidak valid: ada tanda kutip yang belum ditutup.')
  row.push(field)
  if (row.some((cell) => cell.trim())) rows.push(row)
  return rows
}

function parseQuestionRows(rows: string[][]): { questions: ImportedQuestion[]; errors: string[] } {
  if (rows.length === 0) return { questions: [], errors: ['File tidak berisi data.'] }

  const headers = rows[0].map((header) => header.trim().toLowerCase())
  const requiredHeaders = [
    'mata_pelajaran',
    'bab',
    'soal',
    'opsi_a',
    'opsi_b',
    'opsi_c',
    'opsi_d',
    'kunci_jawaban',
  ]
  const missingHeaders = requiredHeaders.filter((header) => !headers.includes(header))
  if (missingHeaders.length) {
    return {
      questions: [],
      errors: [`Kolom wajib tidak ditemukan: ${missingHeaders.join(', ')}.`],
    }
  }

  const columnIndex = (name: string) => headers.indexOf(name)
  const errors: string[] = []
  const questions: ImportedQuestion[] = []

  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex]
    if (row.every((cell) => !cell.trim())) continue
    const value = (name: string) => {
      const index = columnIndex(name)
      return index < 0 ? '' : (row[index] ?? '').trim()
    }
    const lineNumber = rowIndex + 1
    const requiredValues: Array<[string, string]> = [
      ['mata_pelajaran', 'mata pelajaran'],
      ['bab', 'bab'],
      ['soal', 'teks soal'],
      ['opsi_a', 'opsi A'],
      ['opsi_b', 'opsi B'],
      ['opsi_c', 'opsi C'],
      ['opsi_d', 'opsi D'],
      ['kunci_jawaban', 'kunci jawaban'],
    ]
    const missingValues = requiredValues
      .filter(([header]) => !value(header))
      .map(([, label]) => label)
    if (missingValues.length) {
      errors.push(`Baris ${lineNumber}: kolom ${missingValues.join(', ')} wajib diisi.`)
      continue
    }

    const answerValue = value('kunci_jawaban').toUpperCase()
    const answer = /^[A-D]$/.test(answerValue)
      ? answerValue.charCodeAt(0) - 65
      : /^[1-4]$/.test(answerValue)
        ? Number(answerValue) - 1
        : -1
    const level = value('level') || questionLevelOptions[0]
    const difficulty = value('kesulitan') || questionDifficultyOptions[0]
    if (answer < 0) {
      errors.push(`Baris ${lineNumber}: kunci_jawaban harus A, B, C, D, 1, 2, 3, atau 4.`)
    }
    const invalidLevel = !questionLevelOptions.includes(level)
    const invalidDifficulty = !questionDifficultyOptions.includes(difficulty)
    if (invalidLevel) {
      errors.push(`Baris ${lineNumber}: level harus salah satu dari ${questionLevelOptions.join(', ')}.`)
    }
    if (invalidDifficulty) {
      errors.push(`Baris ${lineNumber}: kesulitan harus salah satu dari ${questionDifficultyOptions.join(', ')}.`)
    }
    if (answer < 0 || invalidLevel || invalidDifficulty) continue

    questions.push({
      subject: value('mata_pelajaran'),
      chapter: value('bab'),
      prompt: value('soal'),
      options: [value('opsi_a'), value('opsi_b'), value('opsi_c'), value('opsi_d')],
      answer,
      level,
      difficulty,
    })
  }

  if (questions.length === 0 && errors.length === 0) {
    errors.push('Tambahkan setidaknya satu baris soal setelah baris judul kolom.')
  }
  return { questions, errors }
}

async function parseQuestionFile(file: File): Promise<{ questions: ImportedQuestion[]; errors: string[] }> {
  if (file.name.toLowerCase().endsWith('.csv')) {
    return parseQuestionRows(parseCsvRows(await file.text()))
  }
  if (file.name.toLowerCase().endsWith('.xlsx')) {
    const sheets = await readXlsxFile(file)
    const questionSheet = sheets.find((sheet) => sheet.sheet === 'Bank Soal')
    if (!questionSheet) {
      throw new Error('Lembar "Bank Soal" tidak ditemukan. Gunakan template Excel DOLAN.')
    }
    const rows = questionSheet.data.map((row) => row.map((cell) => cell === null ? '' : String(cell)))
    return parseQuestionRows(rows)
  }
  throw new Error('Pilih file CSV atau Excel (.xlsx).')
}

const navigation = [
  { page: 'home' as Page, label: 'Beranda', icon: 'home' },
  { page: 'questions' as Page, label: 'Bank soal', icon: 'list' },
  { page: 'sessions' as Page, label: 'Sesi game', icon: 'game' },
  { page: 'classes' as Page, label: 'Kelas & siswa', icon: 'users' },
  { page: 'reports' as Page, label: 'Laporan', icon: 'chart' },
  { page: 'settings' as Page, label: 'Pengaturan', icon: 'settings' },
]

const iconPaths: Record<string, string> = {
  home: 'M3 10.5 12 3l9 7.5M5.5 9v11h13V9M9 20v-6h6v6',
  list: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
  game: 'M6 9h12a4 4 0 0 1 3.8 5.2l-.6 2a2 2 0 0 1-3.3 1l-2-2H8l-2 2a2 2 0 0 1-3.3-1l-.6-2A4 4 0 0 1 6 9ZM7 12v4m-2-2h4m8-1h.01M18 15h.01',
  users: 'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m6-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm12 10v-2a4 4 0 0 0-3-3.9m-1-12.1a4 4 0 0 1 0 7.8',
  chart: 'M4 19V5m0 14h17M8 15v-4m5 4V7m5 8v-6',
  settings: 'M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Zm8 3.5-.9-.5.1-1.1-1.5-2.6-1.1.1-.7-.8h-3l-.7.8-1.1-.1-1.5 2.6.1 1.1-.9.5v3l.9.5-.1 1.1 1.5 2.6 1.1-.1.7.8h3l.7-.8 1.1.1 1.5-2.6-.1-1.1.9-.5v-3Z',
  plus: 'M12 5v14M5 12h14',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  back: 'm15 18-6-6 6-6M9 12h11',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12h4',
  check: 'm5 12 4 4L19 6',
  close: 'm18 6-12 12M6 6l12 12',
  search: 'm20 20-4.5-4.5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2h-2zM14 18h6v2h-6z',
  trophy: 'M8 21h8m-4-4v4M7 4h10v6a5 5 0 0 1-10 0V4Zm0 2H4v2a4 4 0 0 0 4 4m9-6h3v2a4 4 0 0 1-4 4',
  shield: 'M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Zm-3-11 2 2 4-4',
  clock: 'M12 8v4l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  book: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22V5.5Zm0 0V19',
  download: 'M12 3v12m-5-5 5 5 5-5M4 20h16',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 20h16',
  trash: 'M3 6h18m-2 0-.9 14H5.9L5 6m4 0V4h6v2m-5 4v6m4-6v6',
}

function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={iconPaths[name] ?? iconPaths.check} />
    </svg>
  )
}

function readSavedQuestions(): Question[] {
  if (localStorage.getItem('dolan.clean-start.v2') !== 'done') {
    localStorage.removeItem('dolan.questions')
    localStorage.removeItem(questionStorageKey)
    localStorage.removeItem(classStorageKey)
    localStorage.removeItem('dolan.clean-start.v1')
    localStorage.setItem('dolan.clean-start.v2', 'done')
  }
  const saved = localStorage.getItem(questionStorageKey)
  if (!saved) return []
  try {
    const parsed: unknown = JSON.parse(saved)
    if (Array.isArray(parsed)) return parsed as Question[]
    throw new Error('Data bank soal bukan daftar yang valid.')
  } catch (error) {
    console.error('Gagal membaca bank soal lokal:', error)
    return []
  }
}

function readSavedClasses(): ClassRecord[] {
  const saved = localStorage.getItem(classStorageKey)
  if (!saved) return []
  try {
    const parsed: unknown = JSON.parse(saved)
    if (Array.isArray(parsed)) return parsed as ClassRecord[]
    throw new Error('Data kelas bukan daftar yang valid.')
  } catch (error) {
    console.error('Gagal membaca data kelas lokal:', error)
    return []
  }
}

function readSavedUsers(): ManagedUser[] {
  const saved = localStorage.getItem(userStorageKey)
  if (!saved) return []
  try {
    const parsed: unknown = JSON.parse(saved)
    if (Array.isArray(parsed)) return parsed as ManagedUser[]
    throw new Error('Data pengguna bukan daftar yang valid.')
  } catch (error) {
    console.error('Gagal membaca data pengguna lokal:', error)
    return []
  }
}

function readRegistrationRequests(): RegistrationRequest[] {
  const saved = localStorage.getItem(registrationStorageKey)
  if (!saved) return []
  try {
    const parsed: unknown = JSON.parse(saved)
    const isRequest = (value: unknown): value is RegistrationRequest =>
      typeof value === 'object' &&
      value !== null &&
      'id' in value && typeof value.id === 'string' &&
      'name' in value && typeof value.name === 'string' &&
      'email' in value && typeof value.email === 'string' &&
      (!('school' in value) || typeof value.school === 'string') &&
      'role' in value && (value.role === 'Guru' || value.role === 'Siswa' || value.role === 'Administrator') &&
      'status' in value && (value.status === 'pending' || value.status === 'approved' || value.status === 'rejected') &&
      'salt' in value && typeof value.salt === 'string' &&
      'passwordHash' in value && typeof value.passwordHash === 'string' &&
      'createdAt' in value && typeof value.createdAt === 'string' && Number.isFinite(Date.parse(value.createdAt))
    if (Array.isArray(parsed) && parsed.every(isRequest)) return parsed
    throw new Error('Daftar permintaan akun bukan daftar yang valid.')
  } catch (error) {
    console.error('Gagal membaca permintaan akun lokal:', error)
    return []
  }
}

function readAdminSettings(): AdminSettings {
  const saved = localStorage.getItem(adminSettingsStorageKey)
  if (!saved) return { studentJoinEnabled: true, pointsPerCorrect: 120 }
  try {
    const parsed: unknown = JSON.parse(saved)
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'studentJoinEnabled' in parsed &&
      typeof parsed.studentJoinEnabled === 'boolean' &&
      'pointsPerCorrect' in parsed &&
      typeof parsed.pointsPerCorrect === 'number'
    ) {
      return { studentJoinEnabled: parsed.studentJoinEnabled, pointsPerCorrect: parsed.pointsPerCorrect }
    }
    throw new Error('Pengaturan administrator tidak valid.')
  } catch (error) {
    console.error('Gagal membaca pengaturan administrator lokal:', error)
    return { studentJoinEnabled: true, pointsPerCorrect: 120 }
  }
}

function readAdminCredential(): AdminCredential | null {
  const saved = localStorage.getItem(adminCredentialStorageKey)
  if (!saved) return null
  try {
    const parsed: unknown = JSON.parse(saved)
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'email' in parsed &&
      typeof parsed.email === 'string' &&
      'salt' in parsed &&
      typeof parsed.salt === 'string' &&
      'passwordHash' in parsed &&
      typeof parsed.passwordHash === 'string'
    ) {
      return { email: parsed.email, salt: parsed.salt, passwordHash: parsed.passwordHash }
    }
    throw new Error('Data akun administrator tidak valid.')
  } catch (error) {
    console.error('Gagal membaca akun administrator lokal:', error)
    return null
  }
}

async function hashAdminPassword(password: string, saltHex: string): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Browser ini tidak mendukung penyimpanan kata sandi yang aman.')
  const salt = Uint8Array.from(saltHex.match(/.{2}/g) ?? [], (byte) => Number.parseInt(byte, 16))
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const hash = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 120000, hash: 'SHA-256' }, key, 256)
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function App() {
  const [todayLabel] = useState(() =>
    new Intl.DateTimeFormat('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
      .format(new Date())
      .toUpperCase(),
  )
  const [role, setRole] = useState<Role>('student')
  const [page, setPage] = useState<Page>('student-splash')
  const [questions, setQuestions] = useState<Question[]>(() => (isSupabaseConfigured ? [] : readSavedQuestions()))
  const [editingQuestionId, setEditingQuestionId] = useState<number | null>(null)
  const [toast, setToast] = useState('')
  const [appDialog, setAppDialog] = useState<AppDialogState | null>(null)
  const dialogSequence = useRef(0)
  const [questionImportErrors, setQuestionImportErrors] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [subjectFilter, setSubjectFilter] = useState('Semua')
  const [selectedAnswer, setSelectedAnswer] = useState<number | null>(null)
  const [questionIndex, setQuestionIndex] = useState(0)
  const [score, setScore] = useState(0)
  const [roomCode, setRoomCode] = useState('')
  const [joinCode, setJoinCode] = useState('')
  const [nickname, setNickname] = useState('')
  const [studentName, setStudentName] = useState('')
  const [className, setClassName] = useState('')
  const [classes, setClasses] = useState<ClassRecord[]>(() => (isSupabaseConfigured ? [] : readSavedClasses()))
  const [users, setUsers] = useState<ManagedUser[]>(() => (isSupabaseConfigured ? [] : readSavedUsers()))
  const [registrationRequests, setRegistrationRequests] = useState<RegistrationRequest[]>(() => (isSupabaseConfigured ? [] : readRegistrationRequests()))
  const [authRole, setAuthRole] = useState<AccountRole>('Siswa')
  const [adminSettings, setAdminSettings] = useState<AdminSettings>(() => (isSupabaseConfigured ? { studentJoinEnabled: true, pointsPerCorrect: 120 } : readAdminSettings()))
  const [adminCredential, setAdminCredential] = useState<AdminCredential | null>(() => (isSupabaseConfigured ? null : readAdminCredential()))
  const [adminAuthenticated, setAdminAuthenticated] = useState(false)
  const [boardReturnRole, setBoardReturnRole] = useState<'teacher' | 'admin'>('teacher')
  const [newQuestion, setNewQuestion] = useState<QuestionDraft>(createEmptyQuestion)
  const [sessionTemplate, setSessionTemplate] = useState('Speed Clash')
  const [gameMode, setGameMode] = useState('Latihan · semua siswa main sampai akhir')
  const [sessionCreated, setSessionCreated] = useState(false)
  const [draftSaved, setDraftSaved] = useState(false)
  const [profileName, setProfileName] = useState('')
  const [profileEmail, setProfileEmail] = useState('')
  const [dbConnected, setDbConnected] = useState(false)
  const [dbSyncError, setDbSyncError] = useState('')

  const cloudReady = isSupabaseConfigured && dbConnected && !dbSyncError

  const activeQuestion = questions.length ? questions[questionIndex % questions.length] : undefined
  const filteredQuestions = useMemo(
    () =>
      questions.filter((question) => {
        const matchesSearch = `${question.prompt} ${question.chapter} ${question.subject}`
          .toLowerCase()
          .includes(search.toLowerCase())
        const matchesSubject = subjectFilter === 'Semua' || question.subject === subjectFilter
        return matchesSearch && matchesSubject
      }),
    [questions, search, subjectFilter],
  )

  useEffect(() => {
    if (!isSupabaseConfigured) return
    let cancelled = false
    loadDatabaseSnapshot()
      .then((snapshot) => {
        if (cancelled) return
        setQuestions(snapshot.questions)
        setClasses(snapshot.classes)
        setUsers(snapshot.users)
        setRegistrationRequests(snapshot.registrationRequests)
        setAdminSettings(snapshot.adminSettings)
        setAdminCredential(snapshot.adminCredential)
        setRoomCode(snapshot.gameSession.roomCode)
        setSessionTemplate(snapshot.gameSession.template)
        setGameMode(snapshot.gameSession.gameMode)
        if (snapshot.gameSession.className) setClassName(snapshot.gameSession.className)
        setSessionCreated(snapshot.gameSession.active)
        setDraftSaved(snapshot.gameSession.draft)
        setDbConnected(true)
        setDbSyncError('')
      })
      .catch((error: unknown) => {
        if (cancelled) return
        const message = error instanceof Error ? error.message : 'Gagal memuat data dari Supabase.'
        console.error('Gagal memuat data Supabase:', error)
        setDbConnected(false)
        setDbSyncError(message)
        setToast(`Koneksi Supabase bermasalah: ${message}`)
      })
    return () => {
      cancelled = true
    }
  }, [])

  async function refreshRegistrationRequests(notify = false) {
    if (!isSupabaseConfigured) return
    try {
      const latest = await fetchRegistrationRequests()
      setRegistrationRequests(latest)
      if (notify) {
        const pending = latest.filter((item) => item.status === 'pending').length
        setToast(pending ? `${pending} permintaan akun menunggu persetujuan.` : 'Daftar pendaftaran sudah diperbarui.')
      }
    } catch (error) {
      console.error('Gagal menyegarkan permintaan pendaftaran:', error)
    }
  }

  useEffect(() => {
    if (!isSupabaseConfigured || !dbConnected) return
    const syncLatest = () => {
      void fetchRegistrationRequests()
        .then((latest) => setRegistrationRequests(latest))
        .catch((error) => console.error('Gagal sinkronisasi pendaftaran:', error))
    }
    const unsubscribe = subscribeToRegistrationRequests(syncLatest)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncLatest()
    }
    window.addEventListener('focus', syncLatest)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      unsubscribe()
      window.removeEventListener('focus', syncLatest)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [dbConnected])

  useEffect(() => {
    if (!isSupabaseConfigured || !adminAuthenticated) return
    if (page !== 'admin-home' && page !== 'admin-users') return
    let cancelled = false
    fetchRegistrationRequests()
      .then((latest) => {
        if (!cancelled) setRegistrationRequests(latest)
      })
      .catch((error) => {
        console.error('Gagal menyegarkan permintaan pendaftaran:', error)
      })
    return () => {
      cancelled = true
    }
  }, [adminAuthenticated, page])

  useEffect(() => {
    if (isSupabaseConfigured) return
    try {
      localStorage.setItem(questionStorageKey, JSON.stringify(questions))
    } catch (error) {
      console.error('Gagal menyimpan bank soal lokal:', error)
    }
  }, [questions])

  useEffect(() => {
    if (isSupabaseConfigured) return
    try {
      localStorage.setItem(classStorageKey, JSON.stringify(classes))
    } catch (error) {
      console.error('Gagal menyimpan data kelas lokal:', error)
    }
  }, [classes])

  useEffect(() => {
    if (isSupabaseConfigured) return
    try {
      localStorage.setItem(userStorageKey, JSON.stringify(users))
    } catch (error) {
      console.error('Gagal menyimpan data pengguna lokal:', error)
    }
  }, [users])

  useEffect(() => {
    if (isSupabaseConfigured) return
    try {
      localStorage.setItem(registrationStorageKey, JSON.stringify(registrationRequests))
    } catch (error) {
      console.error('Gagal menyimpan permintaan akun lokal:', error)
    }
  }, [registrationRequests])

  useEffect(() => {
    if (isSupabaseConfigured) return
    try {
      localStorage.setItem(adminSettingsStorageKey, JSON.stringify(adminSettings))
    } catch (error) {
      console.error('Gagal menyimpan pengaturan administrator lokal:', error)
    }
  }, [adminSettings])

  useEffect(() => {
    if (isSupabaseConfigured) return
    try {
      if (adminCredential) localStorage.setItem(adminCredentialStorageKey, JSON.stringify(adminCredential))
      else localStorage.removeItem(adminCredentialStorageKey)
    } catch (error) {
      console.error('Gagal menyimpan akun administrator lokal:', error)
    }
  }, [adminCredential])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3200)
    return () => window.clearTimeout(timer)
  }, [toast])

  function showAppDialog(dialog: AppDialogSpec) {
    dialogSequence.current += 1
    setAppDialog({ ...dialog, id: dialogSequence.current })
  }

  function showInfo(title: string, message: string) {
    showAppDialog({ kind: 'alert', title, message })
  }

  function requestConfirmation(
    title: string,
    message: string,
    onConfirm: () => void,
    confirmLabel = 'Ya, lanjutkan',
    danger = false,
  ) {
    showAppDialog({ kind: 'confirm', title, message, onConfirm, confirmLabel, danger })
  }

  function requestTextInput(
    title: string,
    message: string,
    onSubmit: (value: string) => void,
    label = 'Nama kelas',
    placeholder = 'Contoh: Kelas 7A',
    submitLabel = 'Tambah kelas',
  ) {
    showAppDialog({ kind: 'prompt', title, message, label, placeholder, submitLabel, onSubmit })
  }

  function handleDialogConfirm(value?: string) {
    const dialog = appDialog
    setAppDialog(null)
    if (dialog?.kind === 'confirm') dialog.onConfirm()
    if (dialog?.kind === 'prompt' && value !== undefined) dialog.onSubmit(value)
  }

  function navigate(nextPage: Page) {
    setPage(nextPage)
    if (nextPage !== 'answer-result' && nextPage !== 'practice-result') {
      setSelectedAnswer(null)
    }
    if (nextPage === 'game' || nextPage === 'practice-question') setQuestionIndex(0)
  }

  function startAnswerFlow(isPractice: boolean) {
    if (!activeQuestion) {
      setToast('Belum ada soal. Tambahkan soal terlebih dahulu.')
      return
    }
    if (selectedAnswer === null) {
      setToast('Pilih jawaban terlebih dahulu.')
      return
    }
    if (selectedAnswer === activeQuestion.answer) setScore((value) => value + adminSettings.pointsPerCorrect)
    navigate(isPractice ? 'practice-result' : 'answer-result')
  }

  function continueQuestion(isPractice: boolean) {
    if (!questions.length) {
      setToast('Tambahkan soal terlebih dahulu untuk memulai.')
      return
    }
    setQuestionIndex((index) => (index + 1) % questions.length)
    setSelectedAnswer(null)
    navigate(isPractice ? 'practice-question' : 'game')
  }

  async function addQuestion(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!newQuestion.prompt.trim() || !newQuestion.subject.trim() || !newQuestion.chapter.trim() || newQuestion.options.some((option) => !option.trim())) {
      setToast('Lengkapi mata pelajaran, bab, teks soal, dan keempat pilihan jawaban.')
      return
    }
    const draft: QuestionDraft = {
      subject: newQuestion.subject.trim(),
      chapter: newQuestion.chapter.trim(),
      level: newQuestion.level,
      difficulty: newQuestion.difficulty,
      prompt: newQuestion.prompt.trim(),
      options: newQuestion.options.map((option) => option.trim()),
      answer: newQuestion.answer,
    }
    try {
      let saved: Question
      if (isSupabaseConfigured) {
        saved = editingQuestionId === null
          ? await insertQuestionRow(draft)
          : await updateQuestionRow({ ...draft, id: editingQuestionId })
      } else {
        saved = { ...draft, id: editingQuestionId ?? Date.now() }
      }
      setQuestions((items) =>
        editingQuestionId === null
          ? [saved, ...items]
          : items.map((existing) => (existing.id === editingQuestionId ? saved : existing)),
      )
      setEditingQuestionId(null)
      setNewQuestion(createEmptyQuestion())
      setToast(editingQuestionId === null ? 'Soal berhasil disimpan ke bank soal.' : 'Perubahan soal berhasil disimpan.')
      navigate(role === 'admin' ? 'admin-content' : 'questions')
    } catch (error) {
      console.error('Gagal menyimpan soal:', error)
      setToast(error instanceof Error ? `Gagal menyimpan soal: ${error.message}` : 'Gagal menyimpan soal ke database.')
    }
  }

  async function importQuestions(file: File) {
    setQuestionImportErrors([])
    if (!/\.(csv|xlsx)$/i.test(file.name)) {
      setQuestionImportErrors(['Pilih file CSV atau Excel (.xlsx).'])
      return
    }

    try {
      const result = await parseQuestionFile(file)
      if (result.errors.length) {
        setQuestionImportErrors(result.errors)
        setToast(`Impor dibatalkan karena ada ${result.errors.length} masalah pada file.`)
        return
      }

      if (isSupabaseConfigured) {
        const inserted = await insertQuestionRows(result.questions)
        setQuestions((current) => [...inserted.reverse(), ...current])
      } else {
        setQuestions((current) => {
          const usedIds = new Set(current.map((question) => question.id))
          let nextId = Date.now()
          const imported = result.questions.map((question) => {
            while (usedIds.has(nextId)) nextId += 1
            const item = { ...question, id: nextId }
            usedIds.add(nextId)
            nextId += 1
            return item
          })
          return [...imported, ...current]
        })
      }
      setSearch('')
      setSubjectFilter('Semua')
      setToast(`${result.questions.length} soal berhasil diimpor.`)
    } catch (error) {
      console.error('Gagal mengimpor bank soal:', error)
      const message = error instanceof Error ? error.message : 'Terjadi kesalahan saat membaca file soal.'
      setQuestionImportErrors([message])
      setToast('Impor soal gagal. Periksa file soal atau koneksi database.')
    }
  }

  function openAddQuestion() {
    setEditingQuestionId(null)
    setNewQuestion(createEmptyQuestion())
    navigate('question-form')
  }

  function openEditQuestion(id: number) {
    const question = questions.find((item) => item.id === id)
    if (!question) {
      setToast('Soal yang ingin diedit tidak ditemukan.')
      return
    }
    setEditingQuestionId(question.id)
    setNewQuestion({
      prompt: question.prompt,
      subject: question.subject,
      chapter: question.chapter,
      level: question.level || questionLevelOptions[0],
      difficulty: question.difficulty || questionDifficultyOptions[0],
      options: question.options,
      answer: question.answer,
    })
    navigate('question-form')
  }

  function removeQuestion(id: number) {
    const question = questions.find((item) => item.id === id)
    if (!question) {
      setToast('Soal yang ingin dihapus tidak ditemukan.')
      return
    }
    requestConfirmation(
      'Hapus soal?',
      `Soal "${question.prompt}" akan dihapus dari bank soal.`,
      () => {
        void (async () => {
          try {
            if (isSupabaseConfigured) await deleteQuestionRow(id)
            setQuestions((items) => items.filter((item) => item.id !== id))
            setToast('Soal berhasil dihapus.')
          } catch (error) {
            console.error('Gagal menghapus soal:', error)
            setToast(error instanceof Error ? `Gagal menghapus soal: ${error.message}` : 'Gagal menghapus soal.')
          }
        })()
      },
      'Hapus soal',
      true,
    )
  }

  async function addClassRecord(name: string, subject = '') {
    const trimmedName = name.trim()
    if (!trimmedName) return false
    if (classes.some((item) => item.name.toLowerCase() === trimmedName.toLowerCase())) {
      setToast('Nama kelas tersebut sudah digunakan.')
      return false
    }
    const item: ClassRecord = {
      name: trimmedName,
      subject: subject.trim(),
      code: `KLS-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
    }
    try {
      if (isSupabaseConfigured) await insertClassRow(item)
      setClasses((items) => [...items, item])
      setClassName(item.name)
      setToast('Kelas berhasil dibuat.')
      return true
    } catch (error) {
      console.error('Gagal membuat kelas:', error)
      setToast(error instanceof Error ? `Gagal membuat kelas: ${error.message}` : 'Gagal membuat kelas.')
      return false
    }
  }

  async function removeClassRecord(code: string) {
    try {
      if (isSupabaseConfigured) await deleteClassRow(code)
      setClasses((items) => items.filter((classItem) => classItem.code !== code))
      setClassName('')
      setToast('Kelas berhasil dihapus.')
    } catch (error) {
      console.error('Gagal menghapus kelas:', error)
      setToast(error instanceof Error ? `Gagal menghapus kelas: ${error.message}` : 'Gagal menghapus kelas.')
    }
  }

  async function addManagedUser(name: string, email: string, userRole: ManagedUser['role']) {
    const normalizedEmail = email.trim().toLowerCase()
    if (users.some((user) => user.email.toLowerCase() === normalizedEmail) || registrationRequests.some((request) => request.email === normalizedEmail)) {
      setToast('Email tersebut sudah terdaftar.')
      return false
    }
    const user: ManagedUser = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: name.trim(),
      email: normalizedEmail,
      role: userRole,
      active: true,
    }
    try {
      if (isSupabaseConfigured) await insertManagedUserRow(user)
      setUsers((items) => [...items, user])
      setToast('Pengguna berhasil ditambahkan.')
      return true
    } catch (error) {
      console.error('Gagal menambah pengguna:', error)
      setToast(error instanceof Error ? `Gagal menambah pengguna: ${error.message}` : 'Gagal menambah pengguna.')
      return false
    }
  }

  async function toggleManagedUser(id: string) {
    const current = users.find((item) => item.id === id)
    if (!current) return
    const nextActive = !current.active
    try {
      if (isSupabaseConfigured) await updateManagedUserActive(id, nextActive)
      setUsers((items) => items.map((item) => (item.id === id ? { ...item, active: nextActive } : item)))
    } catch (error) {
      console.error('Gagal memperbarui status pengguna:', error)
      setToast(error instanceof Error ? `Gagal memperbarui status: ${error.message}` : 'Gagal memperbarui status pengguna.')
    }
  }

  async function removeManagedUser(id: string) {
    try {
      if (isSupabaseConfigured) await deleteManagedUserRow(id)
      setUsers((items) => items.filter((item) => item.id !== id))
      setToast('Data pengguna berhasil dihapus.')
    } catch (error) {
      console.error('Gagal menghapus pengguna:', error)
      setToast(error instanceof Error ? `Gagal menghapus pengguna: ${error.message}` : 'Gagal menghapus pengguna.')
    }
  }

  async function updateAdminSettings(nextSettings: AdminSettings) {
    setAdminSettings(nextSettings)
    if (!isSupabaseConfigured) return
    try {
      await saveAdminSettingsRow(nextSettings)
    } catch (error) {
      console.error('Gagal menyimpan pengaturan:', error)
      setToast(error instanceof Error ? `Gagal menyimpan pengaturan: ${error.message}` : 'Gagal menyimpan pengaturan.')
    }
  }

  async function startSession(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!questions.length || !classes.length) {
      setToast('Buat setidaknya satu soal dan satu kelas sebelum membuat sesi.')
      return
    }
    const nextCode = String(Math.floor(100000 + Math.random() * 900000)).replace(/(\d{3})(\d{3})/, '$1 $2')
    try {
      if (isSupabaseConfigured) {
        await saveGameSessionRow({
          roomCode: nextCode,
          template: sessionTemplate,
          gameMode,
          className,
          active: true,
          draft: false,
        })
      }
      setSessionCreated(true)
      setRoomCode(nextCode)
      setDraftSaved(false)
      setToast('Sesi game berhasil dibuat. Kode room siap dibagikan.')
      navigate(role === 'admin' ? 'admin-sessions' : 'sessions')
    } catch (error) {
      console.error('Gagal membuat sesi game:', error)
      setToast(error instanceof Error ? `Gagal membuat sesi: ${error.message}` : 'Gagal membuat sesi game.')
    }
  }

  async function saveSessionDraft() {
    try {
      if (isSupabaseConfigured) {
        await saveGameSessionRow({
          roomCode: '',
          template: sessionTemplate,
          gameMode,
          className,
          active: false,
          draft: true,
        })
      }
      setDraftSaved(true)
      setToast('Sesi tersimpan sebagai draft.')
      navigate(role === 'admin' ? 'admin-sessions' : 'sessions')
    } catch (error) {
      console.error('Gagal menyimpan draft sesi:', error)
      setToast(error instanceof Error ? `Gagal menyimpan draft: ${error.message}` : 'Gagal menyimpan draft sesi.')
    }
  }

  async function deleteSessionDraft() {
    try {
      if (isSupabaseConfigured) {
        await saveGameSessionRow({
          roomCode: '',
          template: sessionTemplate,
          gameMode,
          className,
          active: false,
          draft: false,
        })
      }
      setDraftSaved(false)
      setToast('Draft sesi dihapus.')
    } catch (error) {
      console.error('Gagal menghapus draft sesi:', error)
      setToast(error instanceof Error ? `Gagal menghapus draft: ${error.message}` : 'Gagal menghapus draft sesi.')
    }
  }

  async function endActiveSession() {
    try {
      if (isSupabaseConfigured) {
        await saveGameSessionRow({
          roomCode: '',
          template: sessionTemplate,
          gameMode,
          className,
          active: false,
          draft: false,
        })
      }
      setSessionCreated(false)
      setDraftSaved(false)
      setRoomCode('')
      setToast('Sesi aktif telah diakhiri.')
    } catch (error) {
      console.error('Gagal mengakhiri sesi:', error)
      setToast(error instanceof Error ? `Gagal mengakhiri sesi: ${error.message}` : 'Gagal mengakhiri sesi.')
    }
  }

  async function enterRoom(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (joinCode.replace(/\D/g, '').length !== 6) {
      setToast('Masukkan kode room 6 digit yang tertera di Smartboard.')
      return
    }
    if (!nickname.trim()) {
      setToast('Masukkan nama panggilan terlebih dahulu.')
      return
    }

    let currentActive = sessionCreated
    let currentRoomCode = roomCode
    let currentQuestions = questions
    let currentJoinEnabled = adminSettings.studentJoinEnabled

    if (isSupabaseConfigured) {
      try {
        const live = await fetchActiveGameSession()
        currentActive = live.session.active
        currentRoomCode = live.session.roomCode
        currentQuestions = live.questions
        currentJoinEnabled = live.settings.studentJoinEnabled
        setSessionCreated(live.session.active)
        setRoomCode(live.session.roomCode)
        setSessionTemplate(live.session.template)
        setGameMode(live.session.gameMode)
        if (live.session.className) setClassName(live.session.className)
        setQuestions(live.questions)
        setAdminSettings(live.settings)
      } catch (error) {
        console.error('Gagal memeriksa sesi aktif:', error)
        setToast(error instanceof Error ? `Gagal memeriksa kode room: ${error.message}` : 'Gagal memeriksa kode room.')
        return
      }
    }

    if (!currentJoinEnabled) {
      setToast('Pendaftaran siswa sedang dinonaktifkan administrator.')
      return
    }
    if (!currentActive || joinCode.replace(/\D/g, '') !== currentRoomCode.replace(/\D/g, '')) {
      setToast('Kode room tidak ditemukan. Minta kode dari guru yang membuat sesi.')
      return
    }
    if (!currentQuestions.length) {
      setToast('Sesi ini belum memiliki soal.')
      return
    }
    setStudentName(nickname.trim())
    setRoomCode(joinCode.replace(/\D/g, '').replace(/(\d{3})(\d{3})/, '$1 $2'))
    navigate('game')
  }

  function openAccountAccess(targetRole: AccountRole, mode: 'login' | 'register') {
    setAuthRole(targetRole)
    if (targetRole === 'Administrator' && mode === 'login') {
      setRole('admin')
      navigate('admin-auth')
      return
    }
    setRole('login')
    navigate(mode === 'login' ? 'account-login' : 'account-register')
  }

  async function registerAccount(name: string, email: string, password: string, school = '') {
    const normalizedEmail = email.trim().toLowerCase()
    if (!name.trim() || !normalizedEmail) throw new Error('Nama dan email wajib diisi.')
    if (authRole === 'Siswa' && !school.trim()) throw new Error('Asal sekolah wajib diisi.')
    if (password.length < 8) throw new Error('Kata sandi harus minimal 8 karakter.')
    if (registrationRequests.some((request) => request.email === normalizedEmail) ||
      users.some((user) => user.email.toLowerCase() === normalizedEmail) ||
      adminCredential?.email === normalizedEmail) {
      throw new Error('Email tersebut sudah terdaftar.')
    }
    const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
    const request: RegistrationRequest = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: name.trim(),
      email: normalizedEmail,
      ...(authRole === 'Siswa' ? { school: school.trim() } : {}),
      role: authRole,
      status: 'pending',
      salt,
      passwordHash: await hashAdminPassword(password, salt),
      createdAt: new Date().toISOString(),
    }
    if (isSupabaseConfigured) await insertRegistrationRow(request)
    setRegistrationRequests((items) => [...items, request])
    setRole('login')
    navigate('account-pending')
  }

  async function loginAccount(email: string, password: string, requestedRole = authRole) {
    const normalizedEmail = email.trim().toLowerCase()
    const account = isSupabaseConfigured
      ? await findRegistrationByEmailAndRole(normalizedEmail, requestedRole)
      : registrationRequests.find((request) => request.email === normalizedEmail && request.role === requestedRole)
    if (!account) throw new Error('Akun tidak ditemukan. Silakan daftar terlebih dahulu.')
    if (account.status === 'pending') throw new Error('Akun sedang menunggu verifikasi administrator.')
    if (account.status === 'rejected') throw new Error('Pendaftaran akun ini ditolak. Hubungi administrator.')
    const passwordHash = await hashAdminPassword(password, account.salt)
    if (passwordHash !== account.passwordHash) throw new Error('Email atau kata sandi salah.')
    setProfileName(account.name)
    setProfileEmail(account.email)
    if (account.role === 'Siswa') {
      setStudentName(account.name)
      setRole('student')
      navigate('student-home')
    } else if (account.role === 'Guru') {
      setRole('teacher')
      navigate('home')
    } else {
      setAdminAuthenticated(true)
      setRole('admin')
      navigate('admin-home')
      void refreshRegistrationRequests()
    }
  }

  async function reviewRegistration(id: string, status: RegistrationRequest['status']) {
    try {
      if (isSupabaseConfigured) await updateRegistrationStatus(id, status)
      setRegistrationRequests((items) => items.map((request) => request.id === id ? { ...request, status } : request))
      const request = registrationRequests.find((item) => item.id === id)
      if (request) setToast(status === 'approved' ? `Akun ${request.name} disetujui.` : `Pendaftaran ${request.name} ditolak.`)
    } catch (error) {
      console.error('Gagal memproses persetujuan akun:', error)
      setToast(error instanceof Error ? `Gagal memperbarui status akun: ${error.message}` : 'Gagal memperbarui status akun.')
    }
  }

  async function createAdminAccount(email: string, password: string) {
    if (adminCredential) throw new Error('Akun administrator sudah dibuat. Silakan masuk.')
    const normalizedEmail = email.trim().toLowerCase()
    if (!normalizedEmail) throw new Error('Email administrator wajib diisi.')
    if (password.length < 8) throw new Error('Kata sandi harus minimal 8 karakter.')
    if (registrationRequests.some((request) => request.email === normalizedEmail) ||
      users.some((user) => user.email.toLowerCase() === normalizedEmail)) {
      throw new Error('Email tersebut sudah terdaftar.')
    }
    const saltBytes = crypto.getRandomValues(new Uint8Array(16))
    const salt = Array.from(saltBytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    const credential = { email: normalizedEmail, salt, passwordHash: await hashAdminPassword(password, salt) }
    if (isSupabaseConfigured) await saveAdminCredentialRow(credential)
    setAdminCredential(credential)
    setAdminAuthenticated(true)
    navigate('admin-home')
    setToast('Akun administrator berhasil dibuat.')
  }

  async function loginAdmin(email: string, password: string) {
    const normalizedEmail = email.trim().toLowerCase()
    if (adminCredential && normalizedEmail === adminCredential.email) {
      const passwordHash = await hashAdminPassword(password, adminCredential.salt)
      if (passwordHash !== adminCredential.passwordHash) throw new Error('Email atau kata sandi administrator salah.')
      setAdminAuthenticated(true)
      setRole('admin')
      navigate('admin-home')
      setToast('Berhasil masuk sebagai administrator.')
      void refreshRegistrationRequests()
      return
    }
    await loginAccount(email, password, 'Administrator')
  }

  function logoutAdmin() {
    setAdminAuthenticated(false)
    setRole('student')
    navigate('student-splash')
    setToast('Kamu sudah keluar dari panel administrator.')
  }

  async function resetApplicationData() {
    try {
      if (isSupabaseConfigured) await clearAllDatabaseRows()
      setQuestions([])
      setClasses([])
      setUsers([])
      setRegistrationRequests([])
      setAdminSettings({ studentJoinEnabled: true, pointsPerCorrect: 120 })
      setSessionCreated(false)
      setDraftSaved(false)
      setRoomCode('')
      setJoinCode('')
      setNickname('')
      setStudentName('')
      setClassName('')
      setScore(0)
      setQuestionIndex(0)
      setSearch('')
      setSubjectFilter('Semua')
      setProfileName('')
      setProfileEmail('')
      setAdminCredential(null)
      setAdminAuthenticated(false)
      setRole('student')
      navigate('student-splash')
      setToast(isSupabaseConfigured ? 'Semua data database Supabase sudah dikosongkan.' : 'Data lokal aplikasi sudah dikosongkan.')
    } catch (error) {
      console.error('Gagal mengosongkan data:', error)
      setToast(error instanceof Error ? `Gagal mengosongkan data: ${error.message}` : 'Gagal mengosongkan data.')
    }
  }

  function exportReport() {
    setToast('Belum ada hasil yang bisa diekspor.')
  }

  const navTo = (target: Page) => () => navigate(target)
  function openBoard() {
    setBoardReturnRole(role === 'admin' ? 'admin' : 'teacher')
    setRole('board')
  }
  function leaveBoard() {
    setRole(boardReturnRole)
    navigate(boardReturnRole === 'admin' ? 'admin-home' : 'home')
  }

  return (
    <div className={`app-shell ${role === 'student' ? 'student-shell' : ''} ${role === 'student' && page === 'student-splash' ? 'splash-shell' : ''}`}>
      {role === 'teacher' && (
        <TeacherSidebar page={page} navigate={navigate} profileName={profileName} onHelp={() => showInfo('Panduan DOLAN', 'Buat bank soal, atur sesi, lalu bagikan kode room ke siswa.')} />
      )}
      {role === 'admin' && adminAuthenticated && (
        <AdminSidebar page={page} navigate={navigate} onLogout={logoutAdmin} pendingCount={registrationRequests.filter((request) => request.status === 'pending').length} cloudReady={cloudReady} />
      )}
      {role === 'student' && page === 'student-splash' ? (
        <StudentSplash
          cloudReady={cloudReady}
          onStudentLogin={() => openAccountAccess('Siswa', 'login')}
          onTeacherLogin={() => openAccountAccess('Guru', 'login')}
          onAdministrator={() => openAccountAccess('Administrator', 'login')}
        />
      ) : (
        <div className="app-main">
          <header className="topbar">
          <div className="topbar-brand">
            {role !== 'teacher' && <Brand />}
            {role === 'teacher' && (
              <>
                <span className="eyebrow">RUANG BELAJAR DIGITAL</span>
                <strong>DOLAN <span className="brand-sub">· Digital Olah Logika Ajar Nusantara</span></strong>
              </>
            )}
          </div>
          <div className="topbar-actions">
            {role !== 'login' && !(role === 'admin' && !adminAuthenticated) && <>
            <label className="role-select-label" htmlFor="role-select">Tampilan</label>
            <select
              id="role-select"
              className="role-select"
              value={role}
              onChange={(event) => {
                const nextRole = event.target.value as Role
                if (nextRole === 'teacher') {
                  openAccountAccess('Guru', 'login')
                  return
                }
                if (nextRole === 'admin') {
                  openAccountAccess('Administrator', 'login')
                  return
                }
                if (nextRole === 'student') {
                  setAdminAuthenticated(false)
                  setRole('student')
                  navigate('student-splash')
                  return
                }
                if (nextRole === 'board') setBoardReturnRole(role === 'admin' ? 'admin' : 'teacher')
                setRole(nextRole)
                navigate('board-game')
              }}
            >
              <option value="teacher">Guru</option>
              <option value="student">Siswa</option>
              {(role === 'teacher' || (role === 'admin' && adminAuthenticated)) && <option value="board">Smartboard</option>}
              <option value="admin">Administrator</option>
            </select>
            </>}
            <button className="icon-button notification-button" aria-label="Notifikasi" onClick={() => {
              void (async () => {
                let latest = registrationRequests
                if (isSupabaseConfigured) {
                  try {
                    latest = await fetchRegistrationRequests()
                    setRegistrationRequests(latest)
                  } catch (error) {
                    console.error('Gagal memuat notifikasi:', error)
                  }
                }
                const pendingCount = latest.filter((request) => request.status === 'pending').length
                if (role === 'admin' && adminAuthenticated && pendingCount) navigate('admin-users')
                else setToast(pendingCount ? `${pendingCount} permintaan akun menunggu persetujuan administrator.` : 'Tidak ada notifikasi baru.')
              })()
            }}>
              <Icon name="bell" />
              {role === 'admin' && adminAuthenticated && registrationRequests.some((request) => request.status === 'pending') && (
                <span className="notification-dot" />
              )}
            </button>
          <div className="avatar avatar-small">{role === 'student' && studentName ? studentName.slice(0, 2).toUpperCase() : 'DL'}</div>
        </div>
      </header>

        <main className="page-content">
          {role === 'teacher' && page === 'home' && (
            <TeacherHome
              dateLabel={todayLabel}
              onNewSession={navTo('session-form')}
              onQuestions={navTo('questions')}
              onSessions={navTo('sessions')}
              onReports={navTo('reports')}
              onOpenBoard={openBoard}
              roomCode={roomCode}
              questionCount={questions.length}
              classCount={classes.length}
              hasSession={sessionCreated}
            />
          )}
          {role === 'login' && (page === 'account-login' || page === 'account-register') && (
            <AccountAccessForm
              role={authRole}
              mode={page === 'account-login' ? 'login' : 'register'}
              cloudReady={cloudReady}
              onLogin={loginAccount}
              onRegister={registerAccount}
              onBack={() => { setRole('student'); navigate('student-splash') }}
              onSwitchMode={(mode) => navigate(mode === 'login' ? 'account-login' : 'account-register')}
            />
          )}
          {role === 'login' && page === 'account-pending' && (
            <AccountPendingPage role={authRole} cloudReady={cloudReady} onBack={() => { setRole('student'); navigate('student-splash') }} />
          )}
          {role === 'admin' && !adminAuthenticated && (
            <AdminAuth
              accountExists={adminCredential !== null}
              cloudReady={cloudReady}
              onCreate={createAdminAccount}
              onLogin={loginAdmin}
              onRequestAccount={() => openAccountAccess('Administrator', 'register')}
              onBack={() => { setRole('student'); navigate('student-splash') }}
            />
          )}
          {role === 'admin' && adminAuthenticated && page === 'admin-home' && (
            <AdminHome
              users={users.length + registrationRequests.filter((request) => request.status === 'approved').length + 1}
              pendingRegistrations={registrationRequests.filter((request) => request.status === 'pending').length}
              classes={classes.length}
              questions={questions.length}
              sessionActive={sessionCreated}
              cloudReady={cloudReady}
              onUsers={navTo('admin-users')}
              onClasses={navTo('admin-classes')}
              onContent={navTo('admin-content')}
              onSessions={navTo('admin-sessions')}
              onSettings={navTo('admin-settings')}
            />
          )}
          {role === 'admin' && adminAuthenticated && page === 'admin-users' && (
            <AdminUsers
              users={users}
              registrations={registrationRequests}
              cloudReady={cloudReady}
              onAddUser={addManagedUser}
              onToggleUser={toggleManagedUser}
              onDeleteUser={removeManagedUser}
              onReview={reviewRegistration}
              onRefresh={() => { void refreshRegistrationRequests(true) }}
              onConfirm={requestConfirmation}
            />
          )}
          {role === 'admin' && adminAuthenticated && page === 'admin-classes' && (
            <AdminClasses
              classes={classes}
              onAddClass={addClassRecord}
              onDeleteClass={removeClassRecord}
              onConfirm={requestConfirmation}
            />
          )}
          {role === 'admin' && adminAuthenticated && page === 'admin-sessions' && (
            <AdminSessions
              sessionActive={sessionCreated}
              draftSaved={draftSaved}
              roomCode={roomCode}
              template={sessionTemplate}
              onCreate={navTo('session-form')}
              onOpenBoard={openBoard}
              onJoinAsStudent={() => openAccountAccess('Siswa', 'login')}
              onDeleteDraft={() => { void deleteSessionDraft() }}
              onConfirm={requestConfirmation}
              onEnd={() => { void endActiveSession() }}
            />
          )}
          {role === 'admin' && adminAuthenticated && page === 'admin-settings' && (
            <AdminSettingsPage
              settings={adminSettings}
              cloudReady={cloudReady}
              onUpdateSettings={updateAdminSettings}
              onReset={resetApplicationData}
              onConfirm={requestConfirmation}
            />
          )}
          {role === 'student' && page === 'student-profile' && (
            <StudentProfile
              studentName={studentName}
              className={className}
              score={score}
              onPractice={navTo('practice')}
              onLeaderboard={navTo('leaderboard')}
            />
          )}
          {((role === 'teacher' && page === 'questions') || (role === 'admin' && adminAuthenticated && page === 'admin-content')) && (
            <QuestionBank
              questions={filteredQuestions}
              totalCount={questions.length}
              subjects={Array.from(new Set(questions.map((question) => question.subject)))}
              search={search}
              setSearch={setSearch}
              subjectFilter={subjectFilter}
              setSubjectFilter={setSubjectFilter}
              onAdd={openAddQuestion}
              onEdit={openEditQuestion}
              onDelete={removeQuestion}
              onImport={importQuestions}
              importErrors={questionImportErrors}
              cloudReady={cloudReady}
              onView={(question) => showInfo(
                question.chapter,
                `${question.prompt}\n\n${question.options.map((option, index) => `${String.fromCharCode(65 + index)}. ${option}`).join('\n')}\n\nKunci jawaban: ${String.fromCharCode(65 + question.answer)}`,
              )}
            />
          )}
          {(role === 'teacher' || (role === 'admin' && adminAuthenticated)) && page === 'question-form' && (
            <QuestionForm
              value={newQuestion}
              isEditing={editingQuestionId !== null}
              onChange={setNewQuestion}
              onSubmit={(event) => { void addQuestion(event) }}
              onCancel={() => navigate(role === 'admin' ? 'admin-content' : 'questions')}
            />
          )}
          {role === 'teacher' && page === 'sessions' && (
            <SessionsPage
              roomCode={roomCode}
              created={sessionCreated}
              draftSaved={draftSaved}
              template={sessionTemplate}
              className={className}
              onCreate={navTo('session-form')}
              onOpenBoard={openBoard}
              onJoinAsStudent={() => openAccountAccess('Siswa', 'login')}
            />
          )}
          {(role === 'teacher' || (role === 'admin' && adminAuthenticated)) && page === 'session-form' && (
            <SessionForm
              template={sessionTemplate}
              setTemplate={setSessionTemplate}
              mode={gameMode}
              setMode={setGameMode}
              classes={classes}
              questions={questions}
              className={className}
              setClassName={setClassName}
              onQuestions={navTo(role === 'admin' ? 'admin-content' : 'questions')}
              onClasses={navTo(role === 'admin' ? 'admin-classes' : 'classes')}
              onSubmit={(event) => { void startSession(event) }}
              onSaveDraft={() => { void saveSessionDraft() }}
              onCancel={navTo('sessions')}
            />
          )}
          {role === 'teacher' && page === 'classes' && (
            <ClassesPage
              classes={classes}
              className={className}
              setClassName={setClassName}
              onAddClass={(name) => addClassRecord(name)}
              onPrompt={requestTextInput}
            />
          )}
          {role === 'teacher' && page === 'reports' && (
            <ReportsPage onExport={exportReport} hasData={false} />
          )}
          {role === 'admin' && adminAuthenticated && page === 'admin-reports' && (
            <ReportsPage onExport={exportReport} hasData={false} />
          )}
          {role === 'teacher' && page === 'settings' && (
            <SettingsPage
              profileName={profileName}
              setProfileName={setProfileName}
              profileEmail={profileEmail}
              setProfileEmail={setProfileEmail}
              onToast={setToast}
            />
          )}
          {role === 'student' && page === 'student-home' && (
            <StudentHome
              studentName={studentName}
              className={className}
              score={score}
              roomCode={roomCode}
              hasSession={sessionCreated}
              questions={questions}
              onJoin={navTo('join')}
              onPractice={navTo('practice')}
              onLeaderboard={navTo('leaderboard')}
            />
          )}
          {role === 'student' && page === 'join' && (
            <JoinRoom
              roomCode={joinCode}
              setRoomCode={setJoinCode}
              nickname={nickname}
              setNickname={setNickname}
              onSubmit={(event) => { void enterRoom(event) }}
              onBack={navTo('student-home')}
            />
          )}
          {role === 'student' && page === 'game' && (
            activeQuestion && <StudentGame
              question={activeQuestion}
              questionNumber={questionIndex + 1}
              questionCount={questions.length}
              template={sessionTemplate}
              selected={selectedAnswer}
              onSelect={setSelectedAnswer}
              onSubmit={() => startAnswerFlow(false)}
              score={score}
              pointsPerCorrect={adminSettings.pointsPerCorrect}
              roomCode={roomCode}
              onBack={navTo('student-home')}
            />
          )}
          {role === 'student' && page === 'answer-result' && (
            activeQuestion && <AnswerResult
              question={activeQuestion}
              selected={selectedAnswer}
              score={score}
              studentName={studentName}
              template={sessionTemplate}
              onNext={() => continueQuestion(false)}
              onHome={navTo('student-home')}
            />
          )}
          {role === 'student' && page === 'practice' && (
            <PracticeList questions={questions} onStart={() => questions.length ? navigate('practice-question') : setToast('Belum ada latihan. Buat soal terlebih dahulu.')} />
          )}
          {role === 'student' && page === 'practice-question' && (
            activeQuestion && <PracticeQuestion
              question={activeQuestion}
              questionNumber={questionIndex + 1}
              questionCount={questions.length}
              selected={selectedAnswer}
              onSelect={setSelectedAnswer}
              onSubmit={() => startAnswerFlow(true)}
              onBack={navTo('practice')}
              onHint={() => setToast('Petunjuk untuk soal ini belum tersedia.')}
            />
          )}
          {role === 'student' && page === 'practice-result' && (
            activeQuestion && <PracticeResult
              question={activeQuestion}
              selected={selectedAnswer}
              score={score}
              studentName={studentName}
              onRetry={() => {
                continueQuestion(true)
              }}
              onLeaderboard={navTo('leaderboard')}
              onHome={navTo('student-home')}
            />
          )}
          {role === 'student' && page === 'leaderboard' && (
            <LeaderboardPage
              className={className}
              onHome={navTo('student-home')}
            />
          )}
          {role === 'board' && (
            sessionCreated && activeQuestion ? <BoardView
              question={activeQuestion}
              roomCode={roomCode}
              questionNumber={questionIndex + 1}
              questionCount={questions.length}
              template={sessionTemplate}
              onNext={() => {
                setQuestionIndex((index) => (index + 1) % questions.length)
                setSelectedAnswer(null)
              }}
              onReveal={() => setToast(`Kunci jawaban: ${activeQuestion.options[activeQuestion.answer]}`)}
              onRole={leaveBoard}
            /> : <EmptyState title="Smartboard siap disiapkan" description="Belum ada sesi aktif. Buat soal dan kelas, lalu mulai sesi dari dashboard guru." action={<Button onClick={leaveBoard}>Kembali ke panel</Button>} />
          )}
        </main>
      </div>
      )}
      {role === 'student' && page !== 'student-splash' && (
        <StudentTabBar page={page} navigate={navigate} />
      )}
      {role === 'teacher' && <TeacherMobileNav page={page} navigate={navigate} />}
      {role === 'admin' && adminAuthenticated && <AdminMobileNav page={page} navigate={navigate} />}
      {toast && <div className="toast" role="status"><Icon name="check" size={18} />{toast}</div>}
      {appDialog && <AppDialog key={appDialog.id} dialog={appDialog} onClose={() => setAppDialog(null)} onConfirm={handleDialogConfirm} />}
    </div>
  )
}

function Brand() {
  return (
    <div className="brand-mark-wrap">
      <img className="brand-mark" src="/dolan-mark.svg" alt="" aria-hidden="true" />
      <strong>DOLAN</strong>
    </div>
  )
}

function TeacherSidebar({
  page,
  navigate,
  profileName,
  onHelp,
}: {
  page: Page
  navigate: (page: Page) => void
  profileName: string
  onHelp: () => void
}) {
  return (
    <aside className="sidebar">
      <Brand />
      <div className="sidebar-caption">WORKSPACE GURU</div>
      <nav className="sidebar-nav" aria-label="Navigasi guru">
        {navigation.map((item) => (
          <button
            className={`nav-item ${page === item.page || (page === 'question-form' && item.page === 'questions') || (page === 'session-form' && item.page === 'sessions') ? 'active' : ''}`}
            key={item.page}
            aria-label={item.label}
            onClick={() => navigate(item.page)}
          >
            <Icon name={item.icon} size={19} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
      <div className="sidebar-bottom">
        <div className="help-card">
          <div className="help-icon">?</div>
          <strong>Butuh bantuan?</strong>
          <span>Lihat panduan penggunaan DOLAN.</span>
          <button onClick={onHelp}>Buka panduan <Icon name="arrow" size={14} /></button>
        </div>
        <button className="profile-button" onClick={() => navigate('settings')}>
          <div className="avatar">{profileName ? profileName.slice(0, 2).toUpperCase() : 'DL'}</div>
          <span><strong>{profileName || 'Profil guru'}</strong><small>Lengkapi profilmu</small></span>
          <span className="profile-chevron">⌄</span>
        </button>
      </div>
    </aside>
  )
}

const adminNavigation: { page: Page; label: string; icon: string }[] = [
  { page: 'admin-home', label: 'Ringkasan', icon: 'home' },
  { page: 'admin-users', label: 'Pengguna', icon: 'users' },
  { page: 'admin-classes', label: 'Kelas', icon: 'book' },
  { page: 'admin-content', label: 'Bank soal', icon: 'list' },
  { page: 'admin-sessions', label: 'Sesi', icon: 'game' },
  { page: 'admin-reports', label: 'Laporan', icon: 'chart' },
  { page: 'admin-settings', label: 'Pengaturan', icon: 'settings' },
]

function AdminSidebar({ page, navigate, onLogout, pendingCount, cloudReady }: { page: Page; navigate: (page: Page) => void; onLogout: () => void; pendingCount: number; cloudReady: boolean }) {
  return (
    <aside className="sidebar admin-sidebar">
      <Brand />
      <div className="admin-identity"><span className="admin-shield"><Icon name="shield" size={17} /></span><span><strong>Administrator</strong><small>Panel pengelolaan</small></span></div>
      <nav className="sidebar-nav" aria-label="Navigasi administrator">
        {adminNavigation.map((item) => <button className={`nav-item ${page === item.page || (page === 'question-form' && item.page === 'admin-content') || (page === 'session-form' && item.page === 'admin-sessions') ? 'active' : ''}`} key={item.page} onClick={() => navigate(item.page)}><Icon name={item.icon} size={19} /><span>{item.label}</span>{item.page === 'admin-users' && pendingCount > 0 && <b className="nav-count">{pendingCount}</b>}</button>)}
      </nav>
      <div className="sidebar-bottom"><div className="admin-local-note"><span className="status-dot" /> {cloudReady ? 'Terhubung ke Supabase' : 'Data tersimpan di browser ini'}</div><button className="profile-button" onClick={() => navigate('admin-settings')}><div className="avatar admin-avatar"><Icon name="shield" size={17} /></div><span><strong>Administrator</strong><small>{cloudReady ? 'Database Supabase' : 'Mode lokal'}</small></span><span className="profile-chevron">⌄</span></button><button className="admin-logout" onClick={onLogout}><Icon name="back" size={15} /> Keluar administrator</button></div>
    </aside>
  )
}

function AdminAuth({ accountExists, cloudReady, onCreate, onLogin, onRequestAccount, onBack }: { accountExists: boolean; cloudReady: boolean; onCreate: (email: string, password: string) => Promise<void>; onLogin: (email: string, password: string) => Promise<void>; onRequestAccount: () => void; onBack: () => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (!accountExists && password !== confirmation) {
      setError('Konfirmasi kata sandi tidak sama.')
      return
    }
    setBusy(true)
    try {
      if (accountExists) await onLogin(email, password)
      else await onCreate(email, password)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Terjadi kesalahan saat memproses akun.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="admin-auth-page">
      <button className="back-link admin-auth-back" onClick={onBack}><Icon name="back" size={16} /> Kembali ke halaman siswa</button>
      <div className="admin-auth-brand"><Brand /><span>AREA TERBATAS</span></div>
      <div className="admin-auth-content">
        <div className="admin-auth-icon"><Icon name="shield" size={27} /></div>
        <span className="eyebrow">{accountExists ? 'AUTENTIKASI ADMINISTRATOR' : 'PENYIAPAN PERTAMA'}</span>
        <h1>{accountExists ? 'Masuk ke panel admin' : 'Buat akun administrator'}</h1>
        <p>{accountExists ? 'Masukkan kredensial administrator untuk melanjutkan.' : cloudReady ? 'Buat akun administrator pertama untuk mengelola database DOLAN di Supabase.' : 'Buat akun administrator pertama. Setelah dibuat, panel hanya dapat dibuka dengan akun ini di browser ini.'}</p>
        <form className="admin-auth-form" onSubmit={submit}>
          <label>Email administrator<input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="nama@email.com" required /></label>
          <label>Kata sandi<input type="password" autoComplete={accountExists ? 'current-password' : 'new-password'} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Minimal 8 karakter" minLength={8} required /></label>
          {!accountExists && <label>Konfirmasi kata sandi<input type="password" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} placeholder="Ulangi kata sandi" minLength={8} required /></label>}
          {error && <p className="admin-auth-error" role="alert">{error}</p>}
          <Button type="submit" disabled={busy}>{busy ? 'Memproses...' : accountExists ? 'Masuk administrator' : 'Buat akun dan lanjutkan'} <Icon name="arrow" size={16} /></Button>
        </form>
        {accountExists && <button className="text-button admin-request-link" onClick={onRequestAccount}>Ajukan akun administrator baru</button>}
        <div className="admin-auth-note"><strong>Catatan keamanan</strong><p>{cloudReady ? 'Kredensial administrator disimpan sebagai hash PBKDF2 di database Supabase untuk akses lintas perangkat.' : 'Akun ini tersimpan di browser ini dan kata sandi disimpan sebagai hash. Untuk akses aman antarperangkat, aplikasi tetap memerlukan backend dan autentikasi server.'}</p></div>
      </div>
    </div>
  )
}

function AdminMobileNav({ page, navigate }: { page: Page; navigate: (page: Page) => void }) {
  const tabs = adminNavigation
  return <nav className="teacher-mobile-nav admin-mobile-nav" aria-label="Navigasi administrator">{tabs.map((item) => <button className={page === item.page || (item.page === 'admin-content' && page === 'question-form') || (item.page === 'admin-sessions' && page === 'session-form') ? 'active' : ''} onClick={() => navigate(item.page)} key={item.page}><Icon name={item.icon} size={19} /><span>{item.label}</span></button>)}</nav>
}

function AdminHome({
  users,
  classes,
  questions,
  sessionActive,
  pendingRegistrations,
  cloudReady,
  onUsers,
  onClasses,
  onContent,
  onSessions,
  onSettings,
}: {
  users: number
  classes: number
  questions: number
  sessionActive: boolean
  pendingRegistrations: number
  cloudReady: boolean
  onUsers: () => void
  onClasses: () => void
  onContent: () => void
  onSessions: () => void
  onSettings: () => void
}) {
  return (
    <>
      <PageHeading eyebrow="PANEL ADMINISTRATOR" title="Pusat kendali DOLAN" description="Kelola pengguna, kelas, materi, sesi, dan pengaturan aplikasi." />
      <div className="admin-welcome-banner"><span className="admin-shield"><Icon name="shield" size={22} /></span><div><strong>Administrator memiliki akses pengelolaan</strong><p>{cloudReady ? 'Perubahan tersimpan langsung ke database Supabase dan tersinkron antar perangkat.' : 'Perubahan disimpan secara lokal pada browser ini. Panel ini belum memakai server atau sistem akun.'}</p></div><span className="admin-local-badge">{cloudReady ? 'SUPABASE' : 'LOKAL'}</span></div>
      {pendingRegistrations > 0 && <button className="admin-pending-banner" onClick={onUsers}><span className="admin-pending-count">{pendingRegistrations}</span><span><strong>Permintaan akun menunggu persetujuan</strong><small>Periksa pendaftaran guru, siswa, atau administrator.</small></span><Icon name="arrow" size={17} /></button>}
      <div className="stats-grid admin-stats"><StatCard label="Pengguna" value={String(users)} detail="Administrator, guru, dan siswa" tone="blue" icon="users" /><StatCard label="Kelas" value={String(classes)} detail="Kelas terdaftar" tone="mint" icon="book" /><StatCard label="Soal" value={String(questions)} detail="Bank soal bersama" tone="orange" icon="list" /><StatCard label="Sesi aktif" value={sessionActive ? '1' : '0'} detail="Status saat ini" tone="purple" icon="game" /></div>
      <section className="panel admin-management-panel"><div className="section-heading"><div><h2>Pengelolaan sistem</h2><p>Pilih bagian yang ingin diatur.</p></div></div><div className="admin-action-grid">
        <button className="admin-action-card" onClick={onUsers}><span className="quick-icon quick-blue"><Icon name="users" /></span><strong>Pengguna</strong><small>{cloudReady ? 'Setujui pendaftaran dan kelola akun' : 'Tambah, aktifkan, atau hapus akun lokal'}</small><Icon name="arrow" size={17} /></button>
        <button className="admin-action-card" onClick={onClasses}><span className="quick-icon quick-mint"><Icon name="book" /></span><strong>Kelas</strong><small>Kelola kelas dan kode bergabung</small><Icon name="arrow" size={17} /></button>
        <button className="admin-action-card" onClick={onContent}><span className="quick-icon quick-orange"><Icon name="list" /></span><strong>Bank soal</strong><small>Kelola semua materi dan soal</small><Icon name="arrow" size={17} /></button>
        <button className="admin-action-card" onClick={onSessions}><span className="quick-icon quick-purple"><Icon name="game" /></span><strong>Sesi game</strong><small>Atur sesi aktif dan draft</small><Icon name="arrow" size={17} /></button>
        <button className="admin-action-card" onClick={onSettings}><span className="quick-icon quick-blue"><Icon name="settings" /></span><strong>Pengaturan sistem</strong><small>Atur akses siswa dan poin</small><Icon name="arrow" size={17} /></button>
      </div></section>
      <EmptyState title="Belum ada aktivitas sistem" description="Aktivitas pengelolaan akan muncul setelah data mulai ditambahkan." />
    </>
  )
}

function AdminUsers({ users, registrations, cloudReady, onAddUser, onToggleUser, onDeleteUser, onReview, onRefresh, onConfirm }: {
  users: ManagedUser[]
  registrations: RegistrationRequest[]
  cloudReady: boolean
  onAddUser: (name: string, email: string, role: ManagedUser['role']) => Promise<boolean>
  onToggleUser: (id: string) => Promise<void>
  onDeleteUser: (id: string) => Promise<void>
  onReview: (id: string, status: RegistrationRequest['status']) => Promise<void>
  onRefresh: () => void
  onConfirm: (title: string, message: string, onConfirm: () => void, confirmLabel?: string, danger?: boolean) => void
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<ManagedUser['role']>('Guru')

  async function addUser(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const created = await onAddUser(name, email, role)
    if (created) {
      setName('')
      setEmail('')
    }
  }

  return (
    <>
      <PageHeading eyebrow="ADMINISTRATOR · AKUN" title="Pengguna" description={cloudReady ? 'Tinjau pendaftaran akun dan kelola data pengguna di Supabase.' : 'Tinjau pendaftaran akun dan kelola data pengguna lokal.'} />
      <section className="panel admin-table-panel"><div className="section-heading"><div><h2>Permintaan pendaftaran</h2><p>{registrations.filter((request) => request.status === 'pending').length} menunggu persetujuan</p></div>{cloudReady && <Button variant="secondary" onClick={onRefresh}>Muat ulang</Button>}</div>{registrations.length ? <div className="table-scroll"><table><thead><tr><th>Nama</th><th>Email</th><th>Peran</th><th>Asal sekolah</th><th>Tanggal</th><th>Status / aksi</th></tr></thead><tbody>{registrations.map((request) => <tr key={request.id}><td><strong>{request.name}</strong></td><td>{request.email}</td><td><span className="pill pill-blue">{request.role}</span></td><td>{request.role === 'Siswa' ? request.school || '—' : '—'}</td><td>{new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium' }).format(new Date(request.createdAt))}</td><td>{request.status === 'pending' ? <><button className="small-action" onClick={() => void onReview(request.id, 'approved')}>Setujui</button><button className="small-action admin-delete-action" onClick={() => void onReview(request.id, 'rejected')}>Tolak</button></> : <span className={`pill ${request.status === 'approved' ? 'pill-mint' : 'pill-orange'}`}>{request.status === 'approved' ? 'Disetujui' : 'Ditolak'}</span>}</td></tr>)}</tbody></table></div> : <EmptyState title="Belum ada pendaftaran" description="Pendaftaran baru akan muncul di sini untuk ditinjau administrator." />}</section>
      <p className="admin-local-note-inline">{cloudReady ? 'Permintaan dan persetujuan ini tersimpan di database Supabase sehingga dapat diakses dari perangkat mana saja.' : 'Permintaan dan persetujuan ini tersimpan di browser ini saja. Sistem belum tersambung ke Supabase.'}</p>
      <p className="admin-local-note-inline">Bagian berikut hanya menyimpan data manual; data tersebut tidak memiliki kredensial dan tidak dapat digunakan untuk masuk.</p>
      <form className="panel admin-form" onSubmit={addUser}><label>Nama<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Nama pengguna" required /></label><label>Email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="nama@email.com" required /></label><label>Peran<select value={role} onChange={(event) => setRole(event.target.value as ManagedUser['role'])}><option>Guru</option><option>Siswa</option></select></label><Button type="submit" icon="plus">Tambah data manual</Button></form>
      <section className="panel admin-table-panel"><div className="section-heading"><div><h2>Data pengguna manual</h2><p>{users.length} data</p></div></div>{users.length ? <div className="table-scroll"><table><thead><tr><th>Nama</th><th>Email</th><th>Peran</th><th>Status</th><th>Aksi</th></tr></thead><tbody>{users.map((user) => <tr key={user.id}><td><strong>{user.name}</strong></td><td>{user.email}</td><td><span className="pill pill-blue">{user.role}</span></td><td><span className={`pill ${user.active ? 'pill-mint' : 'pill-orange'}`}>{user.active ? 'Aktif' : 'Nonaktif'}</span></td><td><button className="small-action" onClick={() => void onToggleUser(user.id)}>{user.active ? 'Nonaktifkan' : 'Aktifkan'}</button><button className="small-action admin-delete-action" onClick={() => onConfirm('Hapus pengguna?', `Data ${user.name} akan dihapus.`, () => { void onDeleteUser(user.id) }, 'Hapus data', true)}>Hapus</button></td></tr>)}</tbody></table></div> : <EmptyState title="Belum ada data manual" description="Tidak ada data pengguna manual." />}</section>
    </>
  )
}

function AdminClasses({ classes, onAddClass, onDeleteClass, onConfirm }: {
  classes: ClassRecord[]
  onAddClass: (name: string, subject: string) => Promise<boolean>
  onDeleteClass: (code: string) => Promise<void>
  onConfirm: (title: string, message: string, onConfirm: () => void, confirmLabel?: string, danger?: boolean) => void
}) {
  const [name, setName] = useState('')
  const [subject, setSubject] = useState('')

  async function addClass(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const created = await onAddClass(name, subject)
    if (created) {
      setName('')
      setSubject('')
    }
  }

  return (
    <>
      <PageHeading eyebrow="ADMINISTRATOR · KELAS" title="Manajemen kelas" description="Buat dan hapus kelas, serta kelola kode bergabung." />
      <form className="panel admin-form" onSubmit={addClass}><label>Nama kelas<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Nama kelas" required /></label><label>Mata pelajaran (opsional)<input value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="Mata pelajaran" /></label><Button type="submit" icon="plus">Tambah kelas</Button></form>
      <section className="admin-class-grid">{classes.length ? classes.map((item) => <article className="panel admin-class-card" key={item.code}><div className="class-avatar">{item.name.slice(0, 1).toUpperCase()}</div><div><span className="eyebrow">{item.subject || 'MATA PELAJARAN BELUM DIISI'}</span><h2>{item.name}</h2><p>Kode bergabung: <strong>{item.code}</strong></p><small>Belum ada data siswa</small></div><Button variant="danger" ariaLabel={`Hapus kelas ${item.name}`} onClick={() => onConfirm('Hapus kelas?', `Kelas ${item.name} akan dihapus.`, () => { void onDeleteClass(item.code) }, 'Hapus kelas', true)}><Icon name="trash" size={15} /></Button></article>) : <EmptyState title="Belum ada kelas" description="Kelas yang dibuat administrator akan muncul di sini." />}</section>
    </>
  )
}

function AdminSessions({ sessionActive, draftSaved, roomCode, template, onCreate, onOpenBoard, onJoinAsStudent, onDeleteDraft, onEnd, onConfirm }: {
  sessionActive: boolean
  draftSaved: boolean
  roomCode: string
  template: string
  onCreate: () => void
  onOpenBoard: () => void
  onJoinAsStudent: () => void
  onDeleteDraft: () => void
  onEnd: () => void
  onConfirm: (title: string, message: string, onConfirm: () => void, confirmLabel?: string, danger?: boolean) => void
}) {
  return (
    <>
      <PageHeading eyebrow="ADMINISTRATOR · SESI" title="Manajemen sesi" description="Pantau sesi yang aktif, buka Smartboard, atau akhiri sesi." action={<Button onClick={onCreate} icon="plus">Buat sesi</Button>} />
      {sessionActive ? <section className="panel admin-session-card"><div className="session-details"><span className="pill pill-mint">AKTIF</span><h2>Sesi belajar baru</h2><p>{template} · Kode room <strong>{roomCode}</strong></p></div><div className="admin-session-actions"><Button variant="secondary" onClick={onOpenBoard}>Buka Smartboard</Button><Button variant="secondary" onClick={onJoinAsStudent}>Tampilan siswa</Button><Button variant="danger" onClick={() => onConfirm('Akhiri sesi?', 'Sesi aktif akan dihentikan.', onEnd, 'Akhiri sesi', true)}>Akhiri sesi</Button></div></section> : draftSaved ? <section className="panel admin-session-card"><div className="session-details"><span className="pill pill-orange">DRAFT</span><h2>Draft sesi</h2><p>{template} · Belum dimulai</p></div><div className="admin-session-actions"><Button variant="secondary" onClick={onCreate}>Lanjutkan pengaturan</Button><Button variant="danger" onClick={() => onConfirm('Hapus draft sesi?', 'Draft sesi akan dihapus.', onDeleteDraft, 'Hapus draft', true)}>Hapus draft</Button></div></section> : <EmptyState title="Tidak ada sesi aktif" description="Sesi aktif akan tampil di sini setelah dibuat." action={<Button onClick={onCreate} icon="plus">Buat sesi</Button>} />}
      <section className="panel admin-session-history"><h2>Riwayat sesi</h2><EmptyState title="Belum ada riwayat sesi" description="Riwayat baru tersedia setelah sesi diselesaikan." /></section>
    </>
  )
}

function AdminSettingsPage({ settings, cloudReady, onUpdateSettings, onReset, onConfirm }: {
  settings: AdminSettings
  cloudReady: boolean
  onUpdateSettings: (nextSettings: AdminSettings) => Promise<void>
  onReset: () => Promise<void>
  onConfirm: (title: string, message: string, onConfirm: () => void, confirmLabel?: string, danger?: boolean) => void
}) {
  return (
    <>
      <PageHeading eyebrow="ADMINISTRATOR · SISTEM" title="Pengaturan sistem" description={cloudReady ? 'Atur akses siswa, aturan poin, dan database Supabase.' : 'Atur akses siswa, aturan poin, dan data lokal aplikasi.'} />
      <div className="settings-stack">
        <section className="panel admin-setting-card"><div><h2>Akses siswa</h2><p>Izinkan siswa bergabung ke sesi dengan kode room.</p></div><label className="admin-switch"><input type="checkbox" checked={settings.studentJoinEnabled} onChange={(event) => void onUpdateSettings({ ...settings, studentJoinEnabled: event.target.checked })} /><span>{settings.studentJoinEnabled ? 'Diaktifkan' : 'Dinonaktifkan'}</span></label></section>
        <section className="panel admin-setting-card"><div><h2>Skor jawaban benar</h2><p>Poin yang ditambahkan untuk setiap jawaban benar.</p></div><label className="admin-score-input"><span>Poin</span><input type="number" min="0" max="10000" value={settings.pointsPerCorrect} onChange={(event) => void onUpdateSettings({ ...settings, pointsPerCorrect: Math.min(10000, Math.max(0, Number(event.target.value))) })} /></label></section>
        <section className="panel admin-danger-zone"><div><h2>{cloudReady ? 'Kosongkan database Supabase' : 'Kosongkan data lokal'}</h2><p>{cloudReady ? 'Menghapus semua pengguna, kelas, soal, sesi, dan pengaturan dari database Supabase.' : 'Menghapus pengguna, kelas, soal, sesi, skor, dan pengaturan lokal dari browser ini.'}</p></div><Button variant="danger" onClick={() => onConfirm('Kosongkan semua data?', cloudReady ? 'Semua pengguna, kelas, soal, sesi, dan pengaturan di Supabase akan dihapus. Tindakan ini tidak dapat dibatalkan.' : 'Semua pengguna, kelas, soal, sesi, skor, dan pengaturan lokal akan dihapus. Tindakan ini tidak dapat dibatalkan.', () => { void onReset() }, 'Kosongkan data', true)}>Kosongkan semua data</Button></section>
      </div>
    </>
  )
}

function PageHeading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string
  title: string
  description?: string
  action?: React.ReactNode
}) {
  return (
    <div className="page-heading">
      <div>
        {eyebrow && <span className="eyebrow">{eyebrow}</span>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {action && <div className="heading-action">{action}</div>}
    </div>
  )
}

function EmptyState({ title, description, action }: { title: string; description: string; action?: React.ReactNode }) {
  return (
    <div className="empty-state panel">
      <div className="empty-icon"><Icon name="plus" size={24} /></div>
      <h2>{title}</h2>
      <p>{description}</p>
      {action && <div className="empty-state-action">{action}</div>}
    </div>
  )
}

function Button({
  children,
  onClick,
  variant = 'primary',
  type = 'button',
  icon,
  disabled = false,
  ariaLabel,
}: {
  children: React.ReactNode
  onClick?: () => void
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger' | 'mint' | 'white'
  type?: 'button' | 'submit'
  icon?: string
  disabled?: boolean
  ariaLabel?: string
}) {
  return (
    <button className={`button button-${variant}`} type={type} onClick={onClick} disabled={disabled} aria-label={ariaLabel}>
      {icon && <Icon name={icon} size={17} />}
      {children}
    </button>
  )
}

function AppDialog({
  dialog,
  onClose,
  onConfirm,
}: {
  dialog: AppDialogState
  onClose: () => void
  onConfirm: (value?: string) => void
}) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  function submitPrompt(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!value.trim()) {
      setError('Bagian ini wajib diisi.')
      return
    }
    onConfirm(value.trim())
  }

  return (
    <div
      className="app-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        className="app-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-dialog-title"
        aria-describedby="app-dialog-message"
      >
        <div className={`app-dialog-icon ${dialog.kind === 'confirm' && dialog.danger ? 'app-dialog-icon-danger' : ''}`}>
          <Icon name={dialog.kind === 'confirm' && dialog.danger ? 'trash' : dialog.kind === 'prompt' ? 'plus' : 'bell'} size={21} />
        </div>
        <h2 id="app-dialog-title">{dialog.title}</h2>
        <p id="app-dialog-message">{dialog.message}</p>
        {dialog.kind === 'prompt' ? (
          <form className="app-dialog-form" onSubmit={submitPrompt}>
            <label>
              {dialog.label}
              <input
                autoFocus
                value={value}
                onChange={(event) => {
                  setValue(event.target.value)
                  if (error) setError('')
                }}
                placeholder={dialog.placeholder}
                maxLength={60}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'app-dialog-error' : undefined}
              />
            </label>
            {error && <span className="app-dialog-error" id="app-dialog-error">{error}</span>}
            <div className="app-dialog-actions">
              <Button variant="secondary" onClick={onClose}>Batal</Button>
              <Button type="submit">{dialog.submitLabel}</Button>
            </div>
          </form>
        ) : (
          <div className="app-dialog-actions">
            <Button variant="secondary" onClick={onClose}>{dialog.kind === 'confirm' ? 'Batal' : 'Tutup'}</Button>
            {dialog.kind === 'confirm' && (
              <Button variant={dialog.danger ? 'danger' : 'primary'} onClick={() => onConfirm()}>{dialog.confirmLabel}</Button>
            )}
          </div>
        )}
      </section>
    </div>
  )
}

function TeacherHome({
  dateLabel,
  onNewSession,
  onQuestions,
  onSessions,
  onReports,
  onOpenBoard,
  questionCount,
  classCount,
  hasSession,
  roomCode,
}: {
  dateLabel: string
  onNewSession: () => void
  onQuestions: () => void
  onSessions: () => void
  onReports: () => void
  onOpenBoard: () => void
  questionCount: number
  classCount: number
  hasSession: boolean
  roomCode: string
}) {
  return (
    <>
      <PageHeading
        eyebrow={dateLabel}
        title="Selamat datang di DOLAN"
        description="Mulai dengan menambahkan soal dan membuat kelas pertamamu."
        action={<Button onClick={onNewSession} icon="plus">Buat sesi game</Button>}
      />
      <section className="hero-panel teacher-hero">
        <div className="hero-copy">
          <span className="pill pill-white">RUANG KELAS DIGITAL</span>
          <h2>Ruang belajarmu<br /><span>dimulai di sini.</span></h2>
          <p>Tambahkan materi dan kelas, lalu susun sesi belajar interaktif sesuai kebutuhanmu.</p>
          <div className="hero-actions">
            <Button onClick={onNewSession} variant="white" icon="arrow">Mulai sesi baru</Button>
            <button className="hero-link" onClick={onQuestions}>Jelajahi bank soal <Icon name="arrow" size={16} /></button>
          </div>
        </div>
        <div className="hero-visual empty-dashboard-visual">
          <span className="empty-icon"><Icon name="plus" size={28} /></span>
          <strong>{questionCount === 0 ? 'Belum ada materi' : 'Materi siap digunakan'}</strong>
          <span>{questionCount} soal · {classCount} kelas</span>
        </div>
      </section>
      <div className="stats-grid">
        <StatCard label="Total soal" value={String(questionCount)} detail="Soal di bank" tone="orange" icon="list" />
        <StatCard label="Total kelas" value={String(classCount)} detail="Kelas yang dibuat" tone="mint" icon="users" />
        <StatCard label="Sesi dibuat" value={hasSession ? '1' : '0'} detail="Sesi belajar" tone="blue" icon="game" />
        <StatCard label="Hasil belajar" value="0" detail="Belum ada hasil" tone="purple" icon="chart" />
      </div>
      <div className="content-grid dashboard-lower">
        <section className="panel upcoming-panel">
          <div className="section-heading">
            <div><h2>Sesi game</h2><p>Daftar sesi yang kamu buat</p></div>
            <button className="text-button" onClick={onSessions}>Lihat semua <Icon name="arrow" size={15} /></button>
          </div>
          {hasSession ? <div className="upcoming-session"><div className="date-block"><Icon name="game" size={20} /></div><div className="session-details"><span className="pill pill-orange">SESI AKTIF</span><h3>Sesi belajar baru</h3><p><Icon name="users" size={15} /> {classCount} kelas dipilih</p></div><Button variant="secondary" onClick={onOpenBoard}>Buka Smartboard</Button></div> : <EmptyState title="Belum ada sesi" description="Sesi yang dibuat akan muncul di sini." action={<Button onClick={onNewSession} icon="plus">Buat sesi</Button>} />}
          {hasSession && <div className="session-footer">Kode room <strong>{roomCode}</strong></div>}
        </section>
        <section className="panel quick-panel">
          <div className="section-heading">
            <div><h2>Akses cepat</h2><p>Lanjutkan pekerjaanmu</p></div>
            <span className="soft-icon"><Icon name="arrow" /></span>
          </div>
          <button className="quick-link" onClick={onQuestions}>
            <span className="quick-icon quick-orange"><Icon name="list" /></span>
            <span><strong>Kelola bank soal</strong><small>Tambah atau edit pertanyaan</small></span>
            <Icon name="arrow" size={17} />
          </button>
          <button className="quick-link" onClick={onReports}>
            <span className="quick-icon quick-mint"><Icon name="chart" /></span>
            <span><strong>Lihat laporan kelas</strong><small>Analisis progres siswa</small></span>
            <Icon name="arrow" size={17} />
          </button>
        </section>
      </div>
      <section className="panel recent-panel">
        <div className="section-heading">
          <div><h2>Aktivitas terbaru</h2><p>Aktivitasmu akan tercatat di sini</p></div>
          <button className="text-button" onClick={onReports}>Lihat laporan <Icon name="arrow" size={15} /></button>
        </div>
        <EmptyState title="Belum ada aktivitas" description="Aktivitas akan muncul setelah kamu membuat soal, kelas, atau sesi." />
      </section>
    </>
  )
}

function StatCard({ label, value, detail, tone, icon }: { label: string; value: string; detail: string; tone: string; icon: string }) {
  return (
    <div className="stat-card">
      <div className={`stat-icon tone-${tone}`}><Icon name={icon} size={20} /></div>
      <div className="stat-copy"><span>{label}</span><strong>{value}</strong><small>{detail}</small></div>
      <span className={`stat-accent accent-${tone}`} />
    </div>
  )
}

function QuestionBank({
  questions,
  totalCount,
  subjects,
  search,
  setSearch,
  subjectFilter,
  setSubjectFilter,
  onAdd,
  onEdit,
  onDelete,
  onImport,
  importErrors,
  cloudReady,
  onView,
}: {
  questions: Question[]
  totalCount: number
  subjects: string[]
  search: string
  setSearch: (value: string) => void
  subjectFilter: string
  setSubjectFilter: (value: string) => void
  onAdd: () => void
  onEdit: (id: number) => void
  onDelete: (id: number) => void
  onImport: (file: File) => void
  importErrors: string[]
  cloudReady: boolean
  onView: (question: Question) => void
}) {
  return (
    <>
      <PageHeading
        eyebrow="MATERI PEMBELAJARAN"
        title="Bank soal"
        description="Kumpulan soal siap pakai untuk berbagai sesi game di kelas."
        action={
          <>
            <a className="button button-secondary" href="/template-soal-dolan.xlsx" download><Icon name="download" size={16} /> Template Excel</a>
            <a className="button button-secondary" href="/template-soal-dolan.csv" download><Icon name="download" size={16} /> Template CSV</a>
            <label className="button button-secondary question-import-button">
              <Icon name="upload" size={16} /> Impor soal
              <input
                type="file"
                accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                aria-label="Pilih file CSV atau Excel untuk impor soal"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0]
                  if (file) void onImport(file)
                  event.currentTarget.value = ''
                }}
              />
            </label>
            <Button variant="secondary" onClick={onAdd}>+ Tambah soal</Button>
            <Button onClick={onAdd} icon="plus">Buat kuis baru</Button>
          </>
        }
      />
      <div className="bank-toolbar">
        <label className="search-field"><Icon name="search" size={18} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cari kuis atau bab..." /></label>
        <div className="filter-pills">
          {['Semua', ...subjects].map((subject) => (
            <button className={`filter-pill ${subjectFilter === subject ? 'selected' : ''}`} key={subject} onClick={() => setSubjectFilter(subject)}>{subject}</button>
          ))}
        </div>
      </div>
      <p className="question-import-help">Template Excel memiliki contoh dan pilihan dropdown. Isi satu baris per soal; kunci jawaban dapat berupa A-D atau 1-4. Kolom level dan kesulitan opsional. File CSV tetap didukung.</p>
      {importErrors.length > 0 && (
        <div className="question-import-feedback" role="alert">
          <strong>Impor dibatalkan. Perbaiki file lalu coba lagi:</strong>
          <ul>{importErrors.map((error, index) => <li key={`${index}-${error}`}>{error}</li>)}</ul>
        </div>
      )}
      <div className="bank-summary"><span><strong>{questions.length}</strong> kuis ditemukan</span><span>Urutkan: <select aria-label="Urutkan kuis"><option>Terbaru</option><option>Nama bab</option></select></span></div>
      {questions.length === 0 ? (
        <EmptyState title={totalCount === 0 ? 'Bank soal masih kosong' : 'Soal belum ditemukan'} description={totalCount === 0 ? 'Tambahkan soal pertamamu untuk mulai menyusun sesi belajar.' : 'Coba ubah kata pencarian atau filter mata pelajaran.'} action={totalCount === 0 ? <Button onClick={onAdd} icon="plus">Tambah soal</Button> : undefined} />
      ) : (
        <div className="question-grid">
          {questions.map((question, index) => (
            <article className={`question-card ${index === 0 ? 'question-card-featured' : ''}`} key={question.id}>
              <div className="question-card-top"><span className={`chapter-badge badge-${index % 4}`}>B{index + 1}</span><span className="pill pill-mint">Siap</span></div>
              <span className="question-subject">{question.subject}</span>
              <h2>{question.chapter}</h2>
              <p className="question-preview">{question.prompt}</p>
              <div className="question-meta"><span><Icon name="list" size={14} /> 4 pilihan</span><span>{question.difficulty}</span></div>
              <div className="question-card-actions">
                <Button variant="secondary" onClick={() => onView(question)}>Lihat soal</Button>
                <Button variant="quiet" onClick={() => onEdit(question.id)}>Edit</Button>
                <Button variant="danger" onClick={() => onDelete(question.id)} ariaLabel={`Hapus soal: ${question.prompt}`}><Icon name="trash" size={14} /></Button>
              </div>
            </article>
          ))}
        </div>
      )}
      {totalCount > 0 && <div className="demo-notice"><span>i</span> {cloudReady ? 'Soal tersimpan di database Supabase.' : 'Soal tersimpan di browser ini.'}</div>}
    </>
  )
}

function QuestionForm({
  value,
  isEditing,
  onChange,
  onSubmit,
  onCancel,
}: {
  value: QuestionDraft
  isEditing: boolean
  onChange: (value: QuestionDraft) => void
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void
  onCancel: () => void
}) {
  return (
    <>
      <button className="back-link" onClick={onCancel}><Icon name="back" size={16} /> Kembali ke bank soal</button>
      <PageHeading eyebrow="BANK SOAL · MATEMATIKA" title={isEditing ? 'Edit soal' : 'Tambah soal'} description={isEditing ? 'Perbarui pertanyaan dan kunci jawaban.' : 'Buat pertanyaan yang siap dimainkan di sesi kelas.'} />
      <form className="form-stack" onSubmit={onSubmit}>
        <section className="panel form-panel">
          <div className="form-section-title"><span>01</span><div><h2>Identitas soal</h2><p>Tentukan materi dan tingkat berpikir.</p></div></div>
          <div className="form-grid form-grid-three">
            <label>Mata pelajaran<input value={value.subject} onChange={(event) => onChange({ ...value, subject: event.target.value })} placeholder="Contoh: Matematika" required /></label>
            <label>Bab / topik<input value={value.chapter} onChange={(event) => onChange({ ...value, chapter: event.target.value })} placeholder="Contoh: Persamaan linear" required /></label>
            <label>Tipe soal<select><option>Pilihan ganda</option></select></label>
            <label>Level Bloom<select value={value.level} onChange={(event) => onChange({ ...value, level: event.target.value })}>{questionLevelOptions.map((level) => <option key={level}>{level}</option>)}</select></label>
            <label>Kesulitan<select value={value.difficulty} onChange={(event) => onChange({ ...value, difficulty: event.target.value })}>{questionDifficultyOptions.map((difficulty) => <option key={difficulty}>{difficulty}</option>)}</select></label>
            <label>Durasi (detik)<input type="number" defaultValue="30" min="5" max="180" /></label>
          </div>
        </section>
        <section className="panel form-panel">
          <div className="form-section-title"><span>02</span><div><h2>Isi soal</h2><p>Tulis pertanyaan dan tandai jawaban yang benar.</p></div></div>
          <label className="full-label">Teks soal<textarea value={value.prompt} onChange={(event) => onChange({ ...value, prompt: event.target.value })} placeholder="Contoh: Jumlah 10 suku pertama deret 2 + 4 + 6 + ... adalah?" rows={3} required /></label>
          <div className="options-heading"><strong>Opsi jawaban</strong><span>Pilih satu sebagai kunci jawaban</span></div>
          <div className="answer-form-list">
            {value.options.map((option, index) => (
              <label className={`answer-form-row ${value.answer === index ? 'answer-key' : ''}`} key={index}>
                <input type="radio" name="correct-answer" checked={value.answer === index} onChange={() => onChange({ ...value, answer: index })} aria-label={`Tandai pilihan ${String.fromCharCode(65 + index)} sebagai jawaban benar`} />
                <b>{String.fromCharCode(65 + index)}</b>
                <input value={option} onChange={(event) => onChange({ ...value, options: value.options.map((item, itemIndex) => itemIndex === index ? event.target.value : item) })} placeholder={`Tulis pilihan ${String.fromCharCode(65 + index)}`} required />
              </label>
            ))}
          </div>
        </section>
        <div className="form-actions"><Button variant="secondary" onClick={onCancel}>Batal</Button><Button type="submit" icon="check">{isEditing ? 'Simpan perubahan' : 'Simpan soal'}</Button></div>
      </form>
    </>
  )
}

function SessionsPage({
  roomCode,
  created,
  draftSaved,
  template,
  className,
  onCreate,
  onOpenBoard,
  onJoinAsStudent,
}: {
  roomCode: string
  created: boolean
  draftSaved: boolean
  template: string
  className: string
  onCreate: () => void
  onOpenBoard: () => void
  onJoinAsStudent: () => void
}) {
  const sessions = [
    ...(created ? [{ title: 'Sesi belajar baru', topic: 'Sesi aktif', template, classLabel: className, time: 'Baru dibuat', status: 'Berlangsung' }] : []),
    ...(draftSaved ? [{ title: 'Draft sesi baru', topic: 'Belum dijadwalkan', template, classLabel: className || 'Belum dipilih', time: 'Belum dijadwalkan', status: 'Draft' }] : []),
  ]
  const activeCount = sessions.filter((session) => session.status === 'Berlangsung').length
  const draftCount = sessions.filter((session) => session.status === 'Draft').length
  return (
    <>
      <PageHeading eyebrow="AKTIVITAS KELAS" title="Sesi game" description="Sesi menghubungkan kuis, template game, kelas, dan jadwal." action={<Button onClick={onCreate} icon="plus">Buat sesi</Button>} />
      <div className="session-count-grid">
        <div className="session-count-card"><span className="count-icon tone-mint">{activeCount}</span><span><strong>Berlangsung</strong><small>Sesi aktif</small></span></div>
        <div className="session-count-card"><span className="count-icon tone-blue">0</span><span><strong>Terjadwal</strong><small>Belum dijadwalkan</small></span></div>
        <div className="session-count-card"><span className="count-icon tone-orange">{draftCount}</span><span><strong>Draft</strong><small>Belum lengkap</small></span></div>
      </div>
      {sessions.length ? <section className="panel table-panel"><div className="table-scroll"><table><thead><tr><th>Sesi</th><th>Template</th><th>Kelas</th><th>Jadwal</th><th>Status</th><th>Aksi</th></tr></thead><tbody>{sessions.map((session) => <tr key={session.title}><td><strong>{session.title}</strong><small>{session.topic}</small></td><td><span className="pill pill-orange">{session.template}</span></td><td>{session.classLabel}</td><td>{session.time}</td><td><span className={`pill ${session.status === 'Berlangsung' ? 'pill-mint' : 'pill-orange'}`}>{session.status}</span></td><td><button className="small-action" onClick={session.status === 'Berlangsung' ? onOpenBoard : onJoinAsStudent}>{session.status === 'Berlangsung' ? 'Buka board' : 'Lihat'}</button></td></tr>)}</tbody></table></div></section> : <EmptyState title="Belum ada sesi game" description="Sesi yang kamu buat akan tampil di sini." action={<Button onClick={onCreate} icon="plus">Buat sesi pertama</Button>} />}
      {created && <div className="room-code-banner"><div className="qr-icon"><Icon name="qr" size={22} /></div><div><strong>Kode room · {roomCode}</strong><p>Bagikan kode ini kepada siswa untuk bergabung.</p></div><Button variant="secondary" onClick={onJoinAsStudent}>Buka tampilan siswa</Button></div>}
    </>
  )
}

function SessionForm({
  template,
  setTemplate,
  mode,
  setMode,
  classes,
  questions,
  className,
  setClassName,
  onQuestions,
  onClasses,
  onSubmit,
  onSaveDraft,
  onCancel,
}: {
  template: string
  setTemplate: (value: string) => void
  mode: string
  setMode: (value: string) => void
  classes: ClassRecord[]
  questions: Question[]
  className: string
  setClassName: (value: string) => void
  onQuestions: () => void
  onClasses: () => void
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void
  onSaveDraft: () => void
  onCancel: () => void
}) {
  const templates = [
    { name: 'Speed Clash', badge: 'MVP', description: 'Tercepat menjawab benar dapat poin terbanyak. Buzzer ada di HP siswa.', bloom: 'C1–C2 · individu', icon: '⚡' },
    { name: 'Territory Grid', badge: 'TIM', description: 'Tim merebut petak papan di Smartboard. Petak sulit bernilai lebih tinggi.', bloom: 'C2–C3 · tim', icon: '▦' },
    { name: 'Coin Wager', badge: 'BARU', description: 'Siswa mempertaruhkan koin sesuai keyakinan sebelum jawaban dibuka.', bloom: 'C4–C5 · metakognisi', icon: '◉' },
  ]
  return (
    <>
      <button className="back-link" onClick={onCancel}><Icon name="back" size={16} /> Kembali ke sesi game</button>
      <PageHeading eyebrow="RANCANG PEMBELAJARAN" title="Buat sesi game" description="Atur materi, cara bermain, dan peserta sebelum mulai." />
      <form className="form-stack" onSubmit={onSubmit}>
        <section className="panel form-panel">
          <div className="form-section-title"><span>01</span><div><h2>Pilih materi</h2><p>Tentukan kuis dan kelas yang akan bermain.</p></div></div>
          <div className="form-grid form-grid-three">
            <label>Kelas<select value={className} onChange={(event) => setClassName(event.target.value)} required><option value="">Pilih kelas</option>{classes.map((item) => <option key={item.code} value={item.name}>{item.name}</option>)}</select></label>
            <label>Bab / kuis<select required defaultValue=""><option value="" disabled>Pilih materi</option>{questions.map((question) => <option value={question.id} key={question.id}>{question.chapter}</option>)}</select></label>
            <label>Jumlah soal<input type="number" defaultValue="1" min="1" max={Math.max(1, questions.length)} /></label>
          </div>
          {(!classes.length || !questions.length) && <div className="session-prerequisites"><p>Sebelum membuat sesi, siapkan:</p><ul>{!classes.length && <li><button type="button" className="text-button" onClick={onClasses}>Buat minimal satu kelas</button></li>}{!questions.length && <li><button type="button" className="text-button" onClick={onQuestions}>Buat minimal satu soal</button></li>}</ul></div>}
        </section>
        <section className="panel form-panel">
          <div className="form-section-title"><span>02</span><div><h2>Pilih template game</h2><p>Tentukan pengalaman belajar untuk kelasmu.</p></div></div>
          <div className="template-grid">
            {templates.map((item) => <button type="button" className={`template-card ${template === item.name ? 'template-selected' : ''}`} onClick={() => setTemplate(item.name)} key={item.name}><div className="template-card-top"><span className="template-emoji">{item.icon}</span><span className="pill pill-orange">{item.badge}</span></div><h3>{item.name}</h3><p>{item.description}</p><strong>{item.bloom}</strong></button>)}
          </div>
        </section>
        <section className="panel form-panel">
          <div className="form-section-title"><span>03</span><div><h2>Mode permainan</h2><p>Pilih ritme belajar untuk sesi ini.</p></div></div>
          <div className="mode-options">{['Latihan · semua siswa main sampai akhir', 'Arena · eliminasi + revival'].map((option) => <button type="button" className={`mode-option ${mode === option ? 'mode-selected' : ''}`} onClick={() => setMode(option)} key={option}>{mode === option && <Icon name="check" size={16} />}{option}</button>)}</div>
          <div className="form-grid form-grid-three schedule-fields"><label>Jadwal<input type="datetime-local" /></label><label>Durasi soal<select><option>30 detik</option><option>20 detik</option><option>45 detik</option></select></label><label>Pengaturan peserta<select><option>Semua siswa di kelas</option><option>Pilih tim</option></select></label></div>
        </section>
        <div className="form-actions"><Button variant="secondary" onClick={onSaveDraft}>Simpan draft</Button><Button type="submit" icon="arrow" disabled={!classes.length || !questions.length}>Buat sesi game</Button></div>
      </form>
    </>
  )
}

function ClassesPage({ classes, className, setClassName, onAddClass, onPrompt }: {
  classes: ClassRecord[]
  className: string
  setClassName: (value: string) => void
  onAddClass: (name: string) => Promise<boolean>
  onPrompt: (title: string, message: string, onSubmit: (value: string) => void, label?: string, placeholder?: string, submitLabel?: string) => void
}) {
  function addClass() {
    onPrompt('Tambah kelas', 'Masukkan nama kelas yang akan dibuat.', (name) => {
      void onAddClass(name)
    })
  }
  return (
    <>
      <PageHeading eyebrow="KOMUNITAS BELAJAR" title="Kelas & siswa" description="Buat kelas untuk mulai mengelola peserta didik." action={<Button icon="plus" onClick={addClass}>Tambah kelas</Button>} />
      <div className="classes-layout">
        <section className="class-list">
          <div className="section-heading"><div><h2>Kelas saya</h2><p>{classes.length} kelas</p></div></div>
          {classes.length ? classes.map((item) => <button className={`class-card ${className === item.name ? 'class-card-active' : ''}`} key={item.code} onClick={() => setClassName(item.name)}><span className="class-avatar">{item.name.slice(0, 1).toUpperCase()}</span><span><strong>{item.name}</strong><small>Kode bergabung: <b>{item.code}</b></small></span><span className="class-count">0 siswa</span></button>) : <EmptyState title="Belum ada kelas" description="Buat kelas pertama untuk mulai mengatur siswa." action={<Button onClick={addClass} icon="plus">Tambah kelas</Button>} />}
        </section>
        <section className="panel roster-panel">
          <div className="roster-head"><div><span className="eyebrow">DAFTAR SISWA</span><h2>{className || 'Pilih kelas'}</h2><p>Siswa yang bergabung akan tampil di sini.</p></div></div>
          <EmptyState title={className ? 'Belum ada siswa' : 'Belum ada kelas dipilih'} description={className ? 'Bagikan kode kelas untuk mengundang siswa.' : 'Buat atau pilih kelas untuk melihat daftar siswa.'} />
        </section>
      </div>
    </>
  )
}

function ReportsPage({ onExport, hasData }: { onExport: () => void; hasData: boolean }) {
  return (
    <>
      <PageHeading eyebrow="INSIGHT PEMBELAJARAN" title="Laporan kelas" description="Hasil belajar akan tampil setelah siswa menyelesaikan sesi." action={<Button onClick={onExport} icon="download" disabled={!hasData}>Unduh laporan</Button>} />
      <EmptyState title="Belum ada data laporan" description="Buat kelas dan sesi, lalu kumpulkan hasil siswa untuk melihat laporan." />
    </>
  )
}

function SettingsPage({
  profileName,
  setProfileName,
  profileEmail,
  setProfileEmail,
  onToast,
}: {
  profileName: string
  setProfileName: (value: string) => void
  profileEmail: string
  setProfileEmail: (value: string) => void
  onToast: (message: string) => void
}) {
  return (
    <>
      <PageHeading eyebrow="PREFERENSI AKUN" title="Pengaturan" description="Kelola profil guru, koneksi perangkat, dan preferensi kelas." />
      <div className="settings-stack">
        <section className="panel settings-card"><div className="settings-card-heading"><span className="settings-avatar">{profileName ? profileName.slice(0, 2).toUpperCase() : '—'}</span><div><h2>Profil guru</h2><p>Informasi profil belum diisi.</p></div></div><div className="form-grid"><label>Nama lengkap<input value={profileName} onChange={(event) => setProfileName(event.target.value)} placeholder="Nama guru" /></label><label>Email<input type="email" value={profileEmail} onChange={(event) => setProfileEmail(event.target.value)} placeholder="nama@sekolah.sch.id" /></label><label>Mata pelajaran<input placeholder="Mata pelajaran" /></label><label>Sekolah<input placeholder="Nama sekolah" /></label></div><div className="settings-save"><Button onClick={() => onToast('Profil berhasil disimpan di sesi ini.')}>Simpan profil</Button></div></section>
        <section className="panel smartboard-settings"><div><span className="settings-icon"><Icon name="game" /></span><div><h2>Smartboard belum terhubung</h2><p>Mulai sesi untuk mengaktifkan tampilan Smartboard.</p></div></div><div className="device-row"><span className="device-dot" /><span><strong>Tidak ada perangkat terhubung</strong><small>Perangkat akan muncul ketika sesi dimulai.</small></span></div></section>
        <section className="panel preference-row"><div><h2>Preferensi sesi</h2><p>Atur tampilan default saat game dimulai.</p></div><label className="toggle"><input type="checkbox" /><span /><b>Tampilkan leaderboard</b></label></section>
      </div>
    </>
  )
}

function StudentHome({
  studentName,
  className,
  score,
  roomCode,
  hasSession,
  questions,
  onJoin,
  onPractice,
  onLeaderboard,
}: {
  studentName: string
  className: string
  score: number
  roomCode: string
  hasSession: boolean
  questions: Question[]
  onJoin: () => void
  onPractice: () => void
  onLeaderboard: () => void
}) {
  return (
    <div className="student-page">
      <div className="student-welcome"><div className="student-avatar">{studentName ? studentName.slice(0, 2).toUpperCase() : '?'}</div><div><small>{className || 'Belum bergabung ke kelas'}</small><h1>{studentName ? `Hai, ${studentName}!` : 'Selamat datang'}</h1></div><button className="icon-button student-bell" aria-label="Notifikasi"><Icon name="bell" /></button></div>
      {hasSession && <section className="student-session-card"><div className="session-live"><i /> Sesi tersedia</div><span className="session-template-chip">ROOM {roomCode}</span><h2>Gabung sesi kelas</h2><p>Masukkan kode room yang diberikan oleh guru.</p><Button variant="white" onClick={onJoin}>Gabung sekarang <span className="round-arrow"><Icon name="arrow" size={16} /></span></Button></section>}
      <button className="join-code-card" onClick={onJoin}><span className="join-icon"><Icon name="qr" /></span><span><strong>Punya kode room?</strong><small>Masukkan kode atau pindai QR di Smartboard</small></span><Icon name="arrow" size={17} /></button>
      <div className="student-stats">
        <div><span>Total poin</span><strong>{score}</strong><small>poin terkumpul</small></div>
        <button onClick={onLeaderboard}><span>Peringkat</span><strong>—</strong><small>Belum tersedia</small></button>
        <div><span>Akurasi</span><strong>—</strong><small>Belum ada hasil</small></div>
      </div>
      <div className="student-section-heading"><h2>Latihan mandiri</h2><button onClick={onPractice}>Lihat semua</button></div>
      {questions.length ? <div className="practice-cards">{questions.slice(0, 3).map((question) => <button className="practice-card" onClick={onPractice} key={question.id}><span className="chapter-badge badge-orange">{question.subject.slice(0, 3).toUpperCase()}</span><span><strong>{question.chapter}</strong><small>{question.subject} · 1 soal</small></span><span className="pill pill-blue">{question.difficulty}</span></button>)}</div> : <EmptyState title="Belum ada latihan" description="Latihan akan tersedia setelah guru menambahkan soal." />}
      <div className="student-bottom-note"><Icon name="book" size={17} /> Ruang belajarmu masih kosong.</div>
    </div>
  )
}

function SplashOrnaments() {
  return (
    <div className="splash-ornaments" aria-hidden="true">
      <div className="splash-ornament ornament-book">
        <svg viewBox="0 0 64 64" fill="none">
          <rect x="6" y="15" width="52" height="36" rx="5" fill="#FF7D6B" stroke="#D94E3E" strokeWidth="2.2" />
          <path d="M10 17c7-3.5 15-2.5 22 2v29c-7-4.5-15-5.5-22-2V17Z" fill="#FFFDF8" stroke="#E4DFD3" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M54 17c-7-3.5-15-2.5-22 2v29c7-4.5 15-5.5 22-2V17Z" fill="#FFF7EB" stroke="#E4DFD3" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M15 24c4-1.3 8-.9 11 1M15 31c4-1.3 8-.9 11 1M15 38c4-1.3 8-.9 11 1M49 24c-4-1.3-8-.9-11 1M49 31c-4-1.3-8-.9-11 1M49 38c-4-1.3-8-.9-11 1" stroke="#8FB0FF" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M39 16v15l3.8-2.8L46.5 31V15" fill="#FFD257" stroke="#E0A11B" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
      </div>
      <div className="splash-ornament ornament-pen">
        <svg viewBox="0 0 64 64" fill="none">
          <path d="m42 12 10 10-25 25-10-10L42 12Z" fill="#FFD257" stroke="#DF9D1D" strokeWidth="2" strokeLinejoin="round" />
          <path d="m45 9 4-4a3.5 3.5 0 0 1 5 0l5 5a3.5 3.5 0 0 1 0 5l-4 4-10-10Z" fill="#FF7D9B" stroke="#D84C6F" strokeWidth="2" strokeLinejoin="round" />
          <path d="m39 15 10 10-3 3-10-10 3-3Z" fill="#E6EEFF" stroke="#9BB2E6" strokeWidth="1.6" />
          <path d="m17 37 10 10-14 4 4-14Z" fill="#FFE6C7" stroke="#D8AE7E" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="m14.5 46 3.5 3.5-5 1.5 1.5-5Z" fill="#1E2B58" />
        </svg>
      </div>
      <div className="splash-ornament ornament-cap">
        <svg viewBox="0 0 64 64" fill="none">
          <path d="M18 30v12c0 4.5 6.5 8 14 8s14-3.5 14-8V30" fill="#283B7A" stroke="#182552" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M32 13 7 24.5 32 36l25-11.5L32 13Z" fill="#3B53A0" stroke="#182552" strokeWidth="2" strokeLinejoin="round" />
          <path d="M51 27v14" stroke="#FFD257" strokeWidth="2.8" strokeLinecap="round" />
          <circle cx="51" cy="43.5" r="3.4" fill="#FFD257" stroke="#DF9D1D" strokeWidth="1.4" />
          <circle cx="32" cy="24.5" r="2.6" fill="#FFD257" />
        </svg>
      </div>
      <div className="splash-ornament ornament-bulb">
        <svg viewBox="0 0 64 64" fill="none">
          <path d="M32 8v5M14 16l3.5 3.5M50 16l-3.5 3.5M9 31h5M50 31h5" stroke="#FFE46B" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M23 36c-3.2-2.8-5-6.6-5-11a14 14 0 1 1 28 0c0 4.4-1.8 8.2-5 11-1.5 1.4-2 3.2-2 5H25c0-1.8-.5-3.6-2-5Z" fill="#FFE46B" stroke="#E5A922" strokeWidth="2" strokeLinejoin="round" />
          <path d="M25 22c1.2-3 4-5 7-5.5" stroke="#FFF9D6" strokeWidth="2.6" strokeLinecap="round" />
          <rect x="24" y="41" width="16" height="5" rx="2.5" fill="#DCE6FF" stroke="#859AC9" strokeWidth="1.6" />
          <rect x="26" y="47" width="12" height="4.5" rx="2.2" fill="#B5C6F0" stroke="#768AB8" strokeWidth="1.6" />
        </svg>
      </div>
      <div className="splash-ornament ornament-dice">
        <svg viewBox="0 0 64 64" fill="none">
          <rect x="11" y="11" width="42" height="42" rx="11" fill="#FFFFFF" stroke="#CFDDFC" strokeWidth="2.2" />
          <circle cx="23" cy="23" r="3.6" fill="#253775" />
          <circle cx="41" cy="23" r="3.6" fill="#253775" />
          <circle cx="32" cy="32" r="4" fill="#FF6F87" />
          <circle cx="23" cy="41" r="3.6" fill="#253775" />
          <circle cx="41" cy="41" r="3.6" fill="#253775" />
        </svg>
      </div>
      <div className="splash-ornament ornament-puzzle">
        <svg viewBox="0 0 64 64" fill="none">
          <path d="M26 14a5 5 0 1 1 10 0h10v11a5 5 0 1 1 0 10v13H35a5 5 0 1 0-10 0H14V35a5 5 0 1 1 0-10V14h12Z" fill="#5CE0CA" stroke="#1E9E89" strokeWidth="2.2" strokeLinejoin="round" />
          <path d="M19 20h10" stroke="#B6FFF2" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      </div>
      <div className="splash-ornament ornament-ruler">
        <svg viewBox="0 0 64 64" fill="none">
          <rect x="17" y="9" width="30" height="46" rx="5" fill="#FFBE5C" stroke="#D9841E" strokeWidth="2.2" />
          <path d="M17 19h10M17 26h7M17 33h10M17 40h7M17 47h10" stroke="#6E4414" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="38" cy="20" r="2.2" fill="#FFF3D6" />
        </svg>
      </div>
      <div className="splash-ornament ornament-trophy">
        <svg viewBox="0 0 64 64" fill="none">
          <path d="M20 17h-7c0 7 3 11 7 12M44 17h7c0 7-3 11-7 12" stroke="#FFD257" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M20 13h24v14c0 7.2-5.4 13-12 13s-12-5.8-12-13V13Z" fill="#FFD257" stroke="#DF9A19" strokeWidth="2" strokeLinejoin="round" />
          <path d="M32 40v8" stroke="#DF9A19" strokeWidth="4" strokeLinecap="round" />
          <rect x="22" y="47" width="20" height="6" rx="2.5" fill="#253775" stroke="#182552" strokeWidth="1.6" />
          <path d="m32 19 1.9 3.8 4.1.6-3 2.9.7 4.1-3.7-2-3.7 2 .7-4.1-3-2.9 4.1-.6L32 19Z" fill="#FFF7D6" />
        </svg>
      </div>
      <span className="splash-math-badge ornament-plus" aria-hidden="true">+</span>
      <span className="splash-math-badge ornament-star" aria-hidden="true">✦</span>
      <span className="splash-math-badge ornament-question" aria-hidden="true">?</span>
    </div>
  )
}

function StudentSplash({
  cloudReady,
  onStudentLogin,
  onTeacherLogin,
  onAdministrator,
}: {
  cloudReady: boolean
  onStudentLogin: () => void
  onTeacherLogin: () => void
  onAdministrator: () => void
}) {
  return (
    <div className="student-splash">
      <SplashOrnaments />
      <div className="access-portal-layout">
        <section className="access-portal-main">
          <div className="access-portal-brand">
            <img src="/dolan-mark.svg" alt="" aria-hidden="true" />
            <strong>DOLAN</strong>
          </div>
          <span className="access-portal-eyebrow">RUANG BELAJAR DIGITAL</span>
          <h1>Selamat datang,<br />silakan pilih!</h1>
          <p className="access-portal-intro">Pilih peran untuk masuk atau membuat akun.</p>
          <div className="access-portal-options">
            <button className="access-role-option" onClick={onStudentLogin}>
              <span className="access-role-icon"><Icon name="users" size={20} /></span>
              <span><strong>Masuk sebagai siswa</strong><small>Belajar dan bergabung ke sesi kelas</small></span>
              <Icon name="arrow" size={18} />
            </button>
            <button className="access-role-option" onClick={onTeacherLogin}>
              <span className="access-role-icon"><Icon name="book" size={20} /></span>
              <span><strong>Masuk sebagai guru</strong><small>Kelola kelas, soal, dan sesi belajar</small></span>
              <Icon name="arrow" size={18} />
            </button>
            <button className="access-role-option" onClick={onAdministrator}>
              <span className="access-role-icon"><Icon name="shield" size={20} /></span>
              <span><strong>Masuk sebagai administrator</strong><small>Kelola akun dan pengaturan aplikasi</small></span>
              <Icon name="arrow" size={18} />
            </button>
          </div>
          <div className="access-portal-local-note"><span className="status-dot" /> {cloudReady ? 'Terhubung ke database Supabase · akses sinkron antar perangkat' : 'Versi uji coba lokal · akun tersimpan di browser ini'}</div>
        </section>
        <aside className="access-portal-aside">
          <span className="access-quote-mark">“</span>
          <blockquote>Belajar jadi lebih seru saat bermain sambil berpikir.</blockquote>
          <p>DOLAN · Digital Olah Logika Ajar Nusantara</p>
        </aside>
      </div>
    </div>
  )
}

function AccountAccessForm({
  role,
  mode,
  cloudReady,
  onLogin,
  onRegister,
  onBack,
  onSwitchMode,
}: {
  role: AccountRole
  mode: 'login' | 'register'
  cloudReady: boolean
  onLogin: (email: string, password: string) => Promise<void>
  onRegister: (name: string, email: string, password: string, school: string) => Promise<void>
  onBack: () => void
  onSwitchMode: (mode: 'login' | 'register') => void
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [school, setSchool] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (mode === 'register' && password !== confirmation) {
      setError('Konfirmasi kata sandi tidak sama.')
      return
    }
    setBusy(true)
    try {
      if (mode === 'login') await onLogin(email, password)
      else await onRegister(name, email, password, school)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Terjadi kesalahan saat memproses akun.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="account-access-page">
      <button className="back-link" onClick={onBack}><Icon name="back" size={16} /> Kembali ke halaman siswa</button>
      <div className="account-access-card">
        <div className="account-access-brand"><Brand /><span>AKUN {role.toUpperCase()}</span></div>
        <div className="account-mode-tabs" role="tablist" aria-label="Pilih mode akses akun">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={mode === 'login' ? 'active' : ''}
            onClick={() => { setError(''); onSwitchMode('login') }}
          >
            Masuk
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            className={mode === 'register' ? 'active' : ''}
            onClick={() => { setError(''); onSwitchMode('register') }}
          >
            Daftar akun
          </button>
        </div>
        <span className="eyebrow">{mode === 'login' ? 'SELAMAT DATANG KEMBALI' : 'PENDAFTARAN AKUN'}</span>
        <h1>{mode === 'login' ? `Masuk sebagai ${role.toLowerCase()}` : `Daftar akun ${role.toLowerCase()}`}</h1>
        <p>{mode === 'login' ? 'Masukkan email dan kata sandi yang terdaftar.' : 'Pendaftaran akan ditinjau administrator sebelum akun dapat digunakan.'}</p>
        <form className="account-access-form" onSubmit={submit}>
          {mode === 'register' && <label>Nama lengkap<input autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Nama lengkap" maxLength={80} required /></label>}
          {mode === 'register' && role === 'Siswa' && <label>Asal sekolah<input value={school} onChange={(event) => setSchool(event.target.value)} placeholder="Nama sekolah" maxLength={150} required /></label>}
          <label>Email<input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="nama@email.com" required /></label>
          <label>Kata sandi<input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Minimal 8 karakter" minLength={8} required /></label>
          {mode === 'register' && <label>Konfirmasi kata sandi<input type="password" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} placeholder="Ulangi kata sandi" minLength={8} required /></label>}
          {error && <p className="admin-auth-error" role="alert">{error}</p>}
          <Button type="submit" disabled={busy}>{busy ? 'Memproses...' : mode === 'login' ? 'Masuk' : 'Kirim pendaftaran'} <Icon name="arrow" size={16} /></Button>
        </form>
        <button className="text-button account-switch-link" onClick={() => { setError(''); onSwitchMode(mode === 'login' ? 'register' : 'login') }}>
          {mode === 'login' ? 'Belum punya akun? Daftar' : 'Sudah punya akun? Masuk'}
        </button>
        <div className="account-demo-note">{cloudReady ? 'Data akun terhubung ke database Supabase dan ditinjau oleh administrator.' : 'Mode uji coba lokal: data akun hanya tersimpan pada browser ini, belum tersambung ke Supabase.'}</div>
      </div>
    </div>
  )
}

function AccountPendingPage({ role, cloudReady, onBack }: { role: AccountRole; cloudReady: boolean; onBack: () => void }) {
  return (
    <div className="account-access-page">
      <div className="account-access-card account-pending-card">
        <span className="pending-check"><Icon name="check" size={24} /></span>
        <span className="eyebrow">PENDAFTARAN TERKIRIM</span>
        <h1>Menunggu verifikasi</h1>
        <p>{cloudReady ? `Pendaftaran akun ${role.toLowerCase()} sudah terkirim ke database Supabase dan menunggu persetujuan administrator.` : `Pendaftaran akun ${role.toLowerCase()} tersimpan di browser ini dan menunggu persetujuan administrator. Kamu dapat masuk setelah pendaftaran disetujui.`}</p>
        <Button onClick={onBack}>Kembali ke halaman siswa</Button>
        <div className="account-demo-note">{cloudReady ? 'Setelah administrator menyetujui di panel admin, kamu bisa langsung masuk dari perangkat mana saja.' : 'Karena ini masih versi lokal, permintaan hanya terlihat oleh administrator yang memakai browser yang sama.'}</div>
      </div>
    </div>
  )
}

function JoinRoom({
  roomCode,
  setRoomCode,
  nickname,
  setNickname,
  onSubmit,
  onBack,
}: {
  roomCode: string
  setRoomCode: (value: string) => void
  nickname: string
  setNickname: (value: string) => void
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void
  onBack: () => void
}) {
  return (
    <div className="join-page"><button className="back-link" onClick={onBack}><Icon name="back" size={16} /> Kembali</button><div className="join-card panel"><div className="join-brand-symbol"><Brand /></div><span className="eyebrow">SIAP BERMAIN?</span><h1>Gabung ke arena</h1><p>Masukkan kode room yang diberikan oleh guru.</p><form onSubmit={onSubmit}><label>Kode room<div className="code-input-wrap"><Icon name="qr" /><input value={roomCode} onChange={(event) => setRoomCode(event.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" placeholder="000 000" maxLength={6} required /></div></label><label>Nama panggilan<input value={nickname} onChange={(event) => setNickname(event.target.value)} placeholder="Nama panggilan" maxLength={20} required /></label><Button type="submit">Masuk arena <Icon name="arrow" size={17} /></Button></form><small className="privacy-note">Nama panggilan hanya digunakan untuk sesi ini.</small></div></div>
  )
}

function StudentGame({
  question,
  questionNumber,
  questionCount,
  template,
  selected,
  onSelect,
  onSubmit,
  score,
  pointsPerCorrect,
  roomCode,
  onBack,
}: {
  question: Question
  questionNumber: number
  questionCount: number
  template: string
  selected: number | null
  onSelect: (index: number | null) => void
  onSubmit: () => void
  score: number
  pointsPerCorrect: number
  roomCode: string
  onBack: () => void
}) {
  const [selectedTile, setSelectedTile] = useState<number | null>(null)
  const territoryTiles = ['A', 'A', '✦', 'B', 'B', 'A', '✦', '·', '·', 'B', '✦', '·', '⌂', '·', '✦', 'C', '·', '·', '·', 'D', 'C', '·', '·', 'D', 'D']
  if (template === 'Territory Grid') {
    return (
      <div className="game-page territory-student-game">
        <div className="game-topbar"><button className="back-link" onClick={onBack}><Icon name="back" size={16} /> Keluar</button><span>ROOM <strong>{roomCode}</strong></span></div>
        <div className="territory-mobile-turn"><span>GILIRAN MENANAM</span><strong>Tim kamu</strong><small>Pilih petak untuk memulai</small></div>
        <p className="territory-mobile-instruction">Pilih satu petak bertanda tunas yang bersebelahan dengan sawah timmu.</p>
        <div className="territory-grid territory-mobile-grid">{territoryTiles.map((tile, index) => <button className={`territory-tile tile-${index % 5} ${tile === '⌂' ? 'tile-home' : ''} ${selectedTile === index ? 'tile-selected' : ''}`} onClick={() => { setSelectedTile(index); onSelect(null) }} key={index}><span>{tile}</span><small>{tile === '⌂' ? '500' : tile === '✦' ? '200' : tile === '·' ? '300' : '100'}</small></button>)}</div>
        {selectedTile === null ? (
          <div className="territory-mobile-footer">Pilih petak dulu</div>
        ) : (
          <section className="territory-mobile-question">
            <span>PETAK {selectedTile + 1} · SOAL {questionNumber}/10</span>
            <h1>{question.prompt}</h1>
            <div className="territory-answer-list">{question.options.map((option, index) => <button className={`board-option option-${index} ${selected === index ? 'game-option-selected' : ''}`} onClick={() => onSelect(index)} key={`${question.id}-tile-${option}`}><b>{String.fromCharCode(65 + index)}</b>{option}</button>)}</div>
            <Button onClick={onSubmit} disabled={selected === null}>Kirim jawaban tim <Icon name="arrow" size={16} /></Button>
          </section>
        )}
      </div>
    )
  }
  return (
    <div className="game-page"><div className="game-topbar"><button className="back-link" onClick={onBack}><Icon name="back" size={16} /> Keluar</button><span>ROOM <strong>{roomCode}</strong></span><span>⚡ {template}</span></div><div className="game-progress-row"><span>Soal {questionNumber} / {questionCount}</span><strong>{score} poin</strong></div><div className="game-progress"><i style={{ width: `${questionNumber / questionCount * 100}%` }} /></div><section className="game-question-card"><div className="game-question-meta"><span className="pill pill-blue">{question.chapter}</span><span className="time-chip"><Icon name="clock" size={15} /> 30 detik</span></div><h1>{question.prompt}</h1><p>Pilih satu jawaban terbaik.</p></section><div className="game-options">{question.options.map((option, index) => <button className={`game-option option-${index} ${selected === index ? 'game-option-selected' : ''}`} onClick={() => onSelect(index)} key={`${question.id}-${option}`}><b>{String.fromCharCode(65 + index)}</b><span>{option}</span>{selected === index && <Icon name="check" size={19} />}</button>)}</div><div className="game-footer"><span>Jawaban benar mendapat {pointsPerCorrect} poin.</span><Button onClick={onSubmit} disabled={selected === null}>Kunci jawaban <Icon name="arrow" size={17} /></Button></div></div>
  )
}

function AnswerResult({
  question,
  selected,
  score,
  studentName,
  template,
  onNext,
  onHome,
}: {
  question: Question
  selected: number | null
  score: number
  studentName: string
  template: string
  onNext: () => void
  onHome: () => void
}) {
  const isCorrect = selected === question.answer
  return (
    <div className="result-page"><div className="result-topline"><button className="back-link" onClick={onHome}><Icon name="back" size={16} /> Beranda</button><span>SOAL SELESAI · {template.toUpperCase()}</span></div><div className={`result-banner ${isCorrect ? 'result-correct' : 'result-wrong'}`}><div className="result-check"><Icon name={isCorrect ? 'check' : 'close'} size={28} /></div><div><span>{isCorrect ? 'JAWABAN BENAR' : 'JAWABAN BELUM TEPAT'}</span><h1>{isCorrect ? `Bagus${studentName ? `, ${studentName}` : ''}!` : 'Coba pelajari lagi'}</h1><p>{isCorrect ? 'Jawabanmu sesuai dengan kunci.' : 'Periksa kembali pembahasan dan kunci jawaban.'}</p></div></div><div className="result-stats"><div><span>Total poin</span><strong className="text-orange">{score}</strong></div><div><span>Hasil soal ini</span><strong>{isCorrect ? 'Benar' : 'Belum tepat'}</strong></div></div><section className="panel explanation-card"><div className="explanation-heading"><span className="explanation-icon">✦</span><div><strong>Pembahasan soal</strong><small>{question.subject} · {question.chapter}</small></div></div><h2>{question.prompt}</h2><div className="answer-review"><span>Jawabanmu <strong>{selected === null ? 'Belum memilih' : question.options[selected]}</strong></span><span>Jawaban benar <strong>{question.options[question.answer]}</strong></span></div></section><div className="result-actions"><Button variant="secondary" onClick={onHome}>Kembali ke beranda</Button><Button onClick={onNext}>Soal berikutnya <Icon name="arrow" size={17} /></Button></div></div>
  )
}

function PracticeList({ questions, onStart }: { questions: Question[]; onStart: () => void }) {
  return (
    <div className="student-page practice-list-page"><div className="student-page-heading"><span className="eyebrow">BELAJAR SESUAI RITMEMU</span><h1>Latihan</h1><p>Latihan dibuat dari soal yang tersedia.</p></div>{questions.length ? <><div className="filter-pills"><button className="filter-pill selected">Semua · {questions.length}</button></div><div className="practice-cards">{questions.map((question) => <button className="practice-card" onClick={onStart} key={question.id}><span className="chapter-badge badge-orange">{question.subject.slice(0, 3).toUpperCase()}</span><span><strong>{question.chapter}</strong><small>{question.subject} · {question.difficulty}</small></span><span className="pill pill-blue">Mulai</span></button>)}</div></> : <EmptyState title="Belum ada latihan" description="Soal latihan akan tersedia setelah guru menambahkan soal." />}</div>
  )
}

function PracticeQuestion({
  question,
  questionNumber,
  questionCount,
  selected,
  onSelect,
  onSubmit,
  onBack,
  onHint,
}: {
  question: Question
  questionNumber: number
  questionCount: number
  selected: number | null
  onSelect: (index: number) => void
  onSubmit: () => void
  onBack: () => void
  onHint: () => void
}) {
  return (
    <div className="practice-question-page"><div className="practice-question-head"><button className="back-round" onClick={onBack}><Icon name="back" size={17} /></button><div><strong>{question.chapter}</strong><small>Soal {questionNumber} dari {questionCount} · {question.level}</small></div></div><div className="step-progress">{Array.from({ length: questionCount }, (_, index) => <i className={index < questionNumber ? 'step-done' : ''} key={index} />)}</div><section className="practice-prompt"><span className="pill pill-orange">{question.subject.toUpperCase()}</span><h1>{question.prompt}</h1></section><div className="practice-answer-options">{question.options.map((option, index) => <button onClick={() => onSelect(index)} className={`practice-answer ${selected === index ? 'practice-answer-selected' : ''}`} key={`${question.id}-practice-${option}`}><b>{String.fromCharCode(65 + index)}</b><span>{option}</span>{selected === index && <Icon name="check" size={17} />}</button>)}</div><div className="confidence-title">Seberapa yakin dengan jawabanmu?</div><div className="confidence-options"><button onClick={onHint}>Ragu</button><button onClick={onHint}>Cukup yakin</button><button onClick={onHint}>Yakin</button></div><div className="practice-question-footer"><button className="text-button" onClick={onHint}>Petunjuk</button><Button onClick={onSubmit} disabled={selected === null}>Periksa jawaban <Icon name="arrow" size={16} /></Button></div></div>
  )
}

function PracticeResult({
  question,
  selected,
  score,
  studentName,
  onRetry,
  onLeaderboard,
  onHome,
}: {
  question: Question
  selected: number | null
  score: number
  studentName: string
  onRetry: () => void
  onLeaderboard: () => void
  onHome: () => void
}) {
  const isCorrect = selected === question.answer
  return (
    <div className="practice-result-page"><div className="practice-result-title"><span>HASIL LATIHAN</span><button className="icon-button" onClick={onHome} aria-label="Tutup"><Icon name="close" /></button></div><div className={`practice-result-score ${isCorrect ? '' : 'practice-score-wrong'}`}><div className="score-ring"><strong>{isCorrect ? '✓' : '—'}</strong></div><div><h1>{isCorrect ? `Jawaban benar${studentName ? `, ${studentName}` : ''}` : 'Jawaban belum tepat'}</h1><p>{question.subject} · {question.chapter}</p></div></div><section className="panel bloom-card"><h2>Pembahasan</h2><p>{question.prompt}</p><div className="answer-review"><span>Jawabanmu <strong>{selected === null ? 'Belum memilih' : question.options[selected]}</strong></span><span>Jawaban benar <strong>{question.options[question.answer]}</strong></span></div></section><div className="practice-result-actions"><Button onClick={onRetry}>Coba soal berikutnya <Icon name="arrow" size={16} /></Button><div><Button variant="secondary" onClick={onHome}>Kembali ke latihan</Button><Button variant="secondary" onClick={onLeaderboard}>Peringkat</Button></div><small>Total poin {score}</small></div></div>
  )
}

function LeaderboardPage({ className, onHome }: { className: string; onHome: () => void }) {
  return (
    <div className="student-page leaderboard-page"><div className="leaderboard-head"><div><button className="back-link" onClick={onHome}><Icon name="back" size={16} /> Beranda</button><h1>Peringkat</h1><small>{className || 'Belum bergabung ke kelas'}</small></div></div><EmptyState title="Belum ada peringkat" description="Peringkat muncul setelah hasil sesi tersedia." /></div>
  )
}

function BoardView({
  question,
  roomCode,
  questionNumber,
  questionCount,
  template,
  onNext,
  onReveal,
  onRole,
}: {
  question: Question
  roomCode: string
  questionNumber: number
  questionCount: number
  template: string
  onNext: () => void
  onReveal: () => void
  onRole: () => void
}) {
  const [selectedTile, setSelectedTile] = useState<number | null>(null)
  const [selectedTerritoryAnswer, setSelectedTerritoryAnswer] = useState<number | null>(null)
  const [territoryAnswerRevealed, setTerritoryAnswerRevealed] = useState(false)
  const territoryTiles = ['A', 'A', '✦', 'B', 'B', 'A', '✦', '·', '·', 'B', '✦', '·', '⌂', '·', '✦', 'C', '·', '·', '·', 'D', 'C', '·', '·', 'D', 'D']
  return (
    <div className={`board-view ${template === 'Territory Grid' ? 'board-territory' : ''}`}>
      <div className="board-topline"><Brand /><div><span>{template} · {question.subject} · {question.chapter}</span><strong>Kode room <b>{roomCode}</b></strong></div></div>
      {template === 'Territory Grid' ? (
        <div className="territory-board-layout">
          <section className="territory-arena">
            <div className="territory-turn"><span>GILIRAN</span><h2>Pilih petak</h2><p>Petak yang dipilih akan menampilkan soal untuk dijawab.</p></div>
            <div className="territory-grid">{territoryTiles.map((tile, index) => <button className={`territory-tile tile-${index % 5} ${tile === '⌂' ? 'tile-home' : ''} ${selectedTile === index ? 'tile-selected' : ''}`} onClick={() => { setSelectedTile(index); setSelectedTerritoryAnswer(null); setTerritoryAnswerRevealed(false) }} key={index}><span>{tile}</span><small>{tile === '⌂' ? '500' : tile === '✦' ? '200' : tile === '·' ? '300' : '100'}</small></button>)}</div>
            <div className="territory-instructions">Papan baru siap dimainkan. Skor dan tim akan tampil setelah siswa bergabung.</div>
          </section>
          <aside className="territory-side">
            <div className="territory-question"><span>SOAL {questionNumber} · PETAK {selectedTile === null ? '—' : selectedTile + 1}</span><h2>{selectedTile === null ? 'Pilih petak di papan' : question.prompt}</h2>{selectedTile !== null && <div className="territory-answer-list">{question.options.map((option, index) => <button className={`board-option option-${index} ${selectedTerritoryAnswer === index ? 'territory-answer-selected' : ''} ${territoryAnswerRevealed && index === question.answer ? 'territory-answer-correct' : ''} ${territoryAnswerRevealed && selectedTerritoryAnswer === index && index !== question.answer ? 'territory-answer-wrong' : ''}`} onClick={() => setSelectedTerritoryAnswer(index)} key={option}><b>{String.fromCharCode(65 + index)}</b>{option}</button>)}</div>}</div>
            <div className="board-ranking"><span>Hasil sesi</span><EmptyState title="Belum ada peserta" description="Hasil akan muncul setelah siswa bergabung." /></div>
            <div className="board-actions"><Button variant="secondary" onClick={() => { setTerritoryAnswerRevealed(true); onReveal() }} disabled={selectedTile === null}>Buka jawaban</Button><Button onClick={onNext}>Soal berikutnya <Icon name="arrow" size={16} /></Button></div>
          </aside>
        </div>
      ) : (
        <div className="board-content">
          <section className="board-main"><div className="board-question-card"><span className="pill pill-blue">SOAL {questionNumber} / {questionCount} · {template.toUpperCase()}</span><h1>{question.prompt}</h1></div><div className="board-options">{question.options.map((option, index) => <div className={`board-option option-${index}`} key={option}><b>{String.fromCharCode(65 + index)}</b>{option}</div>)}</div></section>
          <aside className="board-aside"><div className="board-timer"><span>Waktu</span><strong>—</strong><small>Belum dimulai</small><p>Penghitung waktu dimulai saat sesi berjalan.</p></div><div className="board-ranking"><span>Papan peringkat</span><EmptyState title="Belum ada peserta" description="Peringkat akan muncul setelah siswa bergabung." /></div><div className="board-actions"><Button variant="secondary" onClick={onReveal}>Buka jawaban</Button><Button onClick={onNext}>Soal berikutnya <Icon name="arrow" size={16} /></Button></div></aside>
        </div>
      )}
      <button className="board-exit" onClick={onRole}>Kembali ke dashboard guru</button>
    </div>
  )
}

function StudentTabBar({ page, navigate }: { page: Page; navigate: (page: Page) => void }) {
  const tabs: { page: Page; label: string; icon: string }[] = [
    { page: 'student-home', label: 'Beranda', icon: 'home' },
    { page: 'practice', label: 'Latihan', icon: 'list' },
    { page: 'leaderboard', label: 'Peringkat', icon: 'trophy' },
    { page: 'student-profile', label: 'Profil', icon: 'users' },
  ]
  return <nav className="student-tabbar" aria-label="Navigasi siswa">{tabs.map((tab) => <button className={page === tab.page || (tab.page === 'practice' && (page === 'practice-question' || page === 'practice-result')) || (tab.page === 'student-home' && (page === 'join' || page === 'game' || page === 'answer-result')) ? 'active' : ''} onClick={() => navigate(tab.page)} key={tab.page}><Icon name={tab.icon} size={20} /><span>{tab.label}</span></button>)}</nav>
}

function TeacherMobileNav({ page, navigate }: { page: Page; navigate: (page: Page) => void }) {
  const tabs = navigation
  return <nav className="teacher-mobile-nav" aria-label="Navigasi guru">{tabs.map((tab) => <button className={page === tab.page || (tab.page === 'questions' && page === 'question-form') || (tab.page === 'sessions' && page === 'session-form') ? 'active' : ''} onClick={() => navigate(tab.page)} key={tab.page}><Icon name={tab.icon} size={19} /><span>{tab.label === 'Kelas & siswa' ? 'Kelas' : tab.label === 'Bank soal' ? 'Soal' : tab.label === 'Sesi game' ? 'Sesi' : tab.label}</span></button>)}</nav>
}

function StudentProfile({ studentName, className, score, onPractice, onLeaderboard }: { studentName: string; className: string; score: number; onPractice: () => void; onLeaderboard: () => void }) {
  return (
    <div className="student-page profile-page">
      <div className="student-profile-hero"><div className="student-profile-avatar">{studentName ? studentName.slice(0, 2).toUpperCase() : '?'}</div><span className="eyebrow">PROFIL SISWA</span><h1>{studentName || 'Belum ada nama'}</h1><p>{className || 'Belum bergabung ke kelas'}</p></div>
      <div className="student-stats profile-stats"><div><span>Total poin</span><strong>{score}</strong><small>poin terkumpul</small></div><div><span>Latihan selesai</span><strong>0</strong><small>belum ada aktivitas</small></div><div><span>Streak belajar</span><strong>0 hari</strong><small>mulai belajar kapan saja</small></div></div>
      <EmptyState title="Belum ada progres" description="Progres belajar akan muncul setelah kamu menyelesaikan latihan." />
      <div className="profile-shortcuts"><button className="join-code-card" onClick={onPractice}><span className="join-icon"><Icon name="book" /></span><span><strong>Lanjutkan latihan</strong><small>Belajar sedikit setiap hari</small></span><Icon name="arrow" size={17} /></button><button className="join-code-card" onClick={onLeaderboard}><span className="join-icon"><Icon name="trophy" /></span><span><strong>Lihat peringkat kelas</strong><small>Capaianmu bersama teman</small></span><Icon name="arrow" size={17} /></button></div>
    </div>
  )
}

export default App
