import { createClient, type SupabaseClient } from '@supabase/supabase-js'

function normalizeSupabaseUrl(raw: string | undefined): string {
  if (!raw) return ''
  return raw.trim().replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '')
}

const supabaseUrl = normalizeSupabaseUrl(import.meta.env.VITE_SUPABASE_URL)
const supabaseKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim()

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseKey)

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseKey)
  : null

export type DbQuestion = {
  id: number
  subject: string
  chapter: string
  level: string
  difficulty: string
  prompt: string
  options: string[]
  answer: number
}

export type DbClassRecord = {
  name: string
  code: string
  subject: string
}

export type DbManagedUser = {
  id: string
  name: string
  email: string
  role: 'Guru' | 'Siswa'
  active: boolean
}

export type DbRegistrationRequest = {
  id: string
  name: string
  email: string
  school?: string
  role: 'Guru' | 'Siswa' | 'Administrator'
  status: 'pending' | 'approved' | 'rejected'
  salt: string
  passwordHash: string
  createdAt: string
}

export type DbAdminSettings = {
  studentJoinEnabled: boolean
  pointsPerCorrect: number
}

export type DbAdminCredential = {
  email: string
  salt: string
  passwordHash: string
}

export type DbGameSession = {
  roomCode: string
  template: string
  gameMode: string
  className: string
  active: boolean
  draft: boolean
}

type RegistrationRow = {
  id: string
  name: string
  email: string
  school: string | null
  role: 'Guru' | 'Siswa' | 'Administrator'
  status: 'pending' | 'approved' | 'rejected'
  salt: string
  password_hash: string
  created_at: string
}

function mapRegistrationRow(row: RegistrationRow): DbRegistrationRequest {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    ...(row.school ? { school: row.school } : {}),
    role: row.role,
    status: row.status,
    salt: row.salt,
    passwordHash: row.password_hash,
    createdAt: row.created_at,
  }
}

export type InitialDatabaseSnapshot = {
  questions: DbQuestion[]
  classes: DbClassRecord[]
  users: DbManagedUser[]
  registrationRequests: DbRegistrationRequest[]
  adminSettings: DbAdminSettings
  adminCredential: DbAdminCredential | null
  gameSession: DbGameSession
}

/**
 * Muat seluruh state awal aplikasi dari Supabase secara paralel.
 */
export async function loadDatabaseSnapshot(): Promise<InitialDatabaseSnapshot> {
  if (!supabase) {
    throw new Error('Supabase belum dikonfigurasi.')
  }

  const [
    questionsRes,
    classesRes,
    usersRes,
    registrationsRes,
    settingsRes,
    adminRes,
    sessionRes,
  ] = await Promise.all([
    supabase.from('questions').select('id, subject, chapter, level, difficulty, prompt, options, answer').order('id', { ascending: false }),
    supabase.from('classes').select('name, code, subject').order('created_at', { ascending: true }),
    supabase.from('managed_users').select('id, name, email, role, active').order('created_at', { ascending: true }),
    supabase.from('registration_requests').select('id, name, email, school, role, status, salt, password_hash, created_at').order('created_at', { ascending: true }),
    supabase.from('app_settings').select('student_join_enabled, points_per_correct').eq('id', 1).maybeSingle(),
    supabase.from('admin_credentials').select('email, salt, password_hash').eq('id', 1).maybeSingle(),
    supabase.from('game_sessions').select('room_code, template, game_mode, class_name, active, draft').eq('id', 1).maybeSingle(),
  ])

  const firstError =
    questionsRes.error ??
    classesRes.error ??
    usersRes.error ??
    registrationsRes.error ??
    settingsRes.error ??
    adminRes.error ??
    sessionRes.error

  if (firstError) {
    throw new Error(firstError.message)
  }

  return {
    questions: (questionsRes.data ?? []).map((row) => ({
      id: Number(row.id),
      subject: row.subject,
      chapter: row.chapter,
      level: row.level,
      difficulty: row.difficulty,
      prompt: row.prompt,
      options: Array.isArray(row.options) ? row.options.map(String) : [],
      answer: Number(row.answer),
    })),
    classes: (classesRes.data ?? []).map((row) => ({
      name: row.name,
      code: row.code,
      subject: row.subject ?? '',
    })),
    users: (usersRes.data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      active: Boolean(row.active),
    })),
    registrationRequests: (registrationsRes.data ?? []).map((row) => mapRegistrationRow(row as RegistrationRow)),
    adminSettings: settingsRes.data
      ? {
          studentJoinEnabled: Boolean(settingsRes.data.student_join_enabled),
          pointsPerCorrect: Number(settingsRes.data.points_per_correct),
        }
      : { studentJoinEnabled: true, pointsPerCorrect: 120 },
    adminCredential: adminRes.data
      ? {
          email: adminRes.data.email,
          salt: adminRes.data.salt,
          passwordHash: adminRes.data.password_hash,
        }
      : null,
    gameSession: sessionRes.data
      ? {
          roomCode: sessionRes.data.room_code ?? '',
          template: sessionRes.data.template ?? 'Speed Clash',
          gameMode: sessionRes.data.game_mode ?? 'Latihan · semua siswa main sampai akhir',
          className: sessionRes.data.class_name ?? '',
          active: Boolean(sessionRes.data.active),
          draft: Boolean(sessionRes.data.draft),
        }
      : {
          roomCode: '',
          template: 'Speed Clash',
          gameMode: 'Latihan · semua siswa main sampai akhir',
          className: '',
          active: false,
          draft: false,
        },
  }
}

export async function insertQuestionRow(draft: Omit<DbQuestion, 'id'>): Promise<DbQuestion> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  const { data, error } = await supabase
    .from('questions')
    .insert({
      subject: draft.subject,
      chapter: draft.chapter,
      level: draft.level,
      difficulty: draft.difficulty,
      prompt: draft.prompt,
      options: draft.options,
      answer: draft.answer,
    })
    .select('id, subject, chapter, level, difficulty, prompt, options, answer')
    .single()
  if (error) throw new Error(error.message)
  return { ...data, id: Number(data.id), options: Array.isArray(data.options) ? data.options.map(String) : [] }
}

export async function insertQuestionRows(drafts: Array<Omit<DbQuestion, 'id'>>): Promise<DbQuestion[]> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  const { data, error } = await supabase
    .from('questions')
    .insert(
      drafts.map((draft) => ({
        subject: draft.subject,
        chapter: draft.chapter,
        level: draft.level,
        difficulty: draft.difficulty,
        prompt: draft.prompt,
        options: draft.options,
        answer: draft.answer,
      })),
    )
    .select('id, subject, chapter, level, difficulty, prompt, options, answer')
  if (error) throw new Error(error.message)
  return (data ?? []).map((row) => ({
    ...row,
    id: Number(row.id),
    options: Array.isArray(row.options) ? row.options.map(String) : [],
  }))
}

export async function updateQuestionRow(question: DbQuestion): Promise<DbQuestion> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  const { data, error } = await supabase
    .from('questions')
    .update({
      subject: question.subject,
      chapter: question.chapter,
      level: question.level,
      difficulty: question.difficulty,
      prompt: question.prompt,
      options: question.options,
      answer: question.answer,
    })
    .eq('id', question.id)
    .select('id, subject, chapter, level, difficulty, prompt, options, answer')
    .single()
  if (error) throw new Error(error.message)
  return { ...data, id: Number(data.id), options: Array.isArray(data.options) ? data.options.map(String) : [] }
}

export async function deleteQuestionRow(id: number): Promise<void> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  const { error } = await supabase.from('questions').delete().eq('id', id)
  if (error) throw new Error(error.message)
}

export async function insertClassRow(record: DbClassRecord): Promise<void> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  const { error } = await supabase.from('classes').insert({
    name: record.name,
    code: record.code,
    subject: record.subject,
  })
  if (error) throw new Error(error.message)
}

export async function deleteClassRow(code: string): Promise<void> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  const { error } = await supabase.from('classes').delete().eq('code', code)
  if (error) throw new Error(error.message)
}

export async function insertManagedUserRow(user: DbManagedUser): Promise<void> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  const { error } = await supabase.from('managed_users').insert(user)
  if (error) throw new Error(error.message)
}

export async function updateManagedUserActive(id: string, active: boolean): Promise<void> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  const { error } = await supabase.from('managed_users').update({ active }).eq('id', id)
  if (error) throw new Error(error.message)
}

export async function deleteManagedUserRow(id: string): Promise<void> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  const { error } = await supabase.from('managed_users').delete().eq('id', id)
  if (error) throw new Error(error.message)
}

export async function insertRegistrationRow(request: DbRegistrationRequest): Promise<void> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  const { error } = await supabase.from('registration_requests').insert({
    id: request.id,
    name: request.name,
    email: request.email,
    school: request.school ?? null,
    role: request.role,
    status: request.status,
    salt: request.salt,
    password_hash: request.passwordHash,
    created_at: request.createdAt,
  })
  if (error) {
    if (error.code === '23505') throw new Error('Email tersebut sudah terdaftar.')
    throw new Error(error.message)
  }
}

export async function fetchRegistrationRequests(): Promise<DbRegistrationRequest[]> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  const { data, error } = await supabase
    .from('registration_requests')
    .select('id, name, email, school, role, status, salt, password_hash, created_at')
    .order('created_at', { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? []).map((row) => mapRegistrationRow(row as RegistrationRow))
}

export function subscribeToRegistrationRequests(onChange: () => void): () => void {
  if (!supabase) return () => {}
  const channel = supabase
    .channel('dolan-registration-requests')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'registration_requests' }, () => {
      onChange()
    })
    .subscribe()
  return () => {
    void supabase?.removeChannel(channel)
  }
}

export async function updateRegistrationStatus(id: string, status: DbRegistrationRequest['status']): Promise<void> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  const { error } = await supabase.from('registration_requests').update({ status }).eq('id', id)
  if (error) throw new Error(error.message)
}

export async function findRegistrationByEmailAndRole(
  email: string,
  role: DbRegistrationRequest['role'],
): Promise<DbRegistrationRequest | null> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  const { data, error } = await supabase
    .from('registration_requests')
    .select('id, name, email, school, role, status, salt, password_hash, created_at')
    .eq('email', email)
    .eq('role', role)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data ? mapRegistrationRow(data as RegistrationRow) : null
}

export async function saveAdminCredentialRow(credential: DbAdminCredential): Promise<void> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  const { error } = await supabase.from('admin_credentials').upsert({
    id: 1,
    email: credential.email,
    salt: credential.salt,
    password_hash: credential.passwordHash,
  })
  if (error) throw new Error(error.message)
}

export async function saveAdminSettingsRow(settings: DbAdminSettings): Promise<void> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  const { error } = await supabase.from('app_settings').upsert({
    id: 1,
    student_join_enabled: settings.studentJoinEnabled,
    points_per_correct: settings.pointsPerCorrect,
  })
  if (error) throw new Error(error.message)
}

export async function saveGameSessionRow(session: DbGameSession): Promise<void> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  const { error } = await supabase.from('game_sessions').upsert({
    id: 1,
    room_code: session.roomCode,
    template: session.template,
    game_mode: session.gameMode,
    class_name: session.className,
    active: session.active,
    draft: session.draft,
    updated_at: new Date().toISOString(),
  })
  if (error) throw new Error(error.message)
}

export async function fetchActiveGameSession(): Promise<{
  session: DbGameSession
  questions: DbQuestion[]
  settings: DbAdminSettings
}> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  const [sessionRes, questionsRes, settingsRes] = await Promise.all([
    supabase.from('game_sessions').select('room_code, template, game_mode, class_name, active, draft').eq('id', 1).maybeSingle(),
    supabase.from('questions').select('id, subject, chapter, level, difficulty, prompt, options, answer').order('id', { ascending: false }),
    supabase.from('app_settings').select('student_join_enabled, points_per_correct').eq('id', 1).maybeSingle(),
  ])
  const err = sessionRes.error ?? questionsRes.error ?? settingsRes.error
  if (err) throw new Error(err.message)
  return {
    session: sessionRes.data
      ? {
          roomCode: sessionRes.data.room_code ?? '',
          template: sessionRes.data.template ?? 'Speed Clash',
          gameMode: sessionRes.data.game_mode ?? 'Latihan · semua siswa main sampai akhir',
          className: sessionRes.data.class_name ?? '',
          active: Boolean(sessionRes.data.active),
          draft: Boolean(sessionRes.data.draft),
        }
      : { roomCode: '', template: 'Speed Clash', gameMode: 'Latihan · semua siswa main sampai akhir', className: '', active: false, draft: false },
    questions: (questionsRes.data ?? []).map((row) => ({
      id: Number(row.id),
      subject: row.subject,
      chapter: row.chapter,
      level: row.level,
      difficulty: row.difficulty,
      prompt: row.prompt,
      options: Array.isArray(row.options) ? row.options.map(String) : [],
      answer: Number(row.answer),
    })),
    settings: settingsRes.data
      ? { studentJoinEnabled: Boolean(settingsRes.data.student_join_enabled), pointsPerCorrect: Number(settingsRes.data.points_per_correct) }
      : { studentJoinEnabled: true, pointsPerCorrect: 120 },
  }
}

export async function clearAllDatabaseRows(): Promise<void> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.')
  const results = await Promise.all([
    supabase.from('questions').delete().gte('id', 0),
    supabase.from('classes').delete().neq('code', ''),
    supabase.from('managed_users').delete().neq('id', ''),
    supabase.from('registration_requests').delete().neq('id', ''),
    supabase.from('admin_credentials').delete().eq('id', 1),
    supabase.from('app_settings').upsert({ id: 1, student_join_enabled: true, points_per_correct: 120 }),
    supabase.from('game_sessions').upsert({
      id: 1,
      room_code: '',
      template: 'Speed Clash',
      game_mode: 'Latihan · semua siswa main sampai akhir',
      class_name: '',
      active: false,
      draft: false,
      updated_at: new Date().toISOString(),
    }),
  ])
  const err = results.find((r) => r.error)?.error
  if (err) throw new Error(err.message)
}
