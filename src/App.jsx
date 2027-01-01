import { useEffect, useRef, useState } from 'react'
import * as tus from 'tus-js-client'
import { authStorageKey, supabase, supabaseAnonKey, supabaseUrl } from './supabase'

function clearPersistedAuth() {
  const projectKeys = []
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (key && (key === authStorageKey || /^sb-[a-z0-9]+-auth-token$/.test(key))) projectKeys.push(key)
  }
  projectKeys.forEach(key => localStorage.removeItem(key))

  if (authStorageKey === null) return
  localStorage.removeItem(authStorageKey)
}

const STORAGE_BUCKET = 'memories'
const MAX_UPLOAD_SIZE = 250 * 1024 * 1024
const ICON_OPTIONS = [
  ['📁', 'Folder'],
  ['✈️', 'Travel'],
  ['💃', 'Dance'],
  ['🎂', 'Birthday'],
  ['👨‍👩‍👧', 'Family'],
  ['🏆',  'Achievement'],
  ['🛕', 'Temple'],
  ['🎉', 'Celebration'],
  ['🎥', 'Video'],
  ['🌊', 'Beach'],
  ['🏫', 'School'],
  ['🚌', 'School trip'],
  ['📚', 'Books'],
  ['🧪', 'Science'],
  ['⚽', 'Sports'],
  ['🎨', 'Art'],
  ['🎭', 'Performance'],
  ['🍽️', 'Food'],
  ['🚗', 'Road trip'],
  ['⛺', 'Camping'],
  ['💍', 'Wedding'],
  ['👶', 'Baby'],
  ['🐾', 'Pets'],
  ['🎄', 'Holiday'],
  ['🎈', 'Party'],
  ['🌅', 'Sunset'],
  ['🎓', 'Graduation'],
  ['🏠', 'Home'],
  ['📸', 'Photography'],
  ['🎵', 'Music'],
  ['🌿', 'Nature']
]

async function removeAlbumFiles(albumIds) {
  if (!albumIds.length) return null
  const { data, error } = await supabase.from('media').select('storage_path').in('album_id', albumIds)
  if (error) return error
  const paths = data.map(item => item.storage_path)
  if (!paths.length) return null
  const { error: storageError } = await supabase.storage.from(STORAGE_BUCKET).remove(paths)
  return storageError
}

async function uploadMediaFile(file, storagePath, onProgress) {
  const { data, error } = await supabase.auth.getSession()
  if (error) throw error
  if (!data.session) throw new Error('Admin session expired. Sign in again and retry the upload.')

  const projectUrl = new URL(supabaseUrl)
  const storageHost = projectUrl.hostname.replace(/\.supabase\.co$/, '.storage.supabase.co')
  await new Promise((resolve, reject) => {
    const upload = new tus.Upload(file, {
      endpoint: `${projectUrl.protocol}//${storageHost}/storage/v1/upload/resumable`,
      retryDelays: [0, 3000, 5000, 10000, 20000],
      headers: {
        authorization: `Bearer ${data.session.access_token}`,
        apikey: supabaseAnonKey
      },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      chunkSize: 6 * 1024 * 1024,
      metadata: {
        bucketName: STORAGE_BUCKET,
        objectName: storagePath,
        contentType: file.type,
        cacheControl: '3600'
      },
      onError: reject,
      onProgress,
      onSuccess: resolve
    })
    upload.start()
  })
}

function getUploadErrorMessage(error, file) {
  if (error instanceof tus.DetailedError && error.originalResponse?.getStatus() === 413) {
    const fileSizeMb = Math.ceil(file.size / (1024 * 1024))
    return `Supabase rejected this ${fileSizeMb} MB file because it exceeds the project's global Storage limit. Set Storage → Settings → Global file size limit to at least ${fileSizeMb} MB. Supabase Free is capped at 50 MB; upgrading to Pro is required. The bucket limit cannot override the project limit.`
  }
  return error.message
}

function getSupabaseLoadError(error, resourceName) {
  const message = error?.message || ''
  if (/fetch|network|failed|dns|name_not_resolved/i.test(message)) {
    return `The Supabase project is unreachable. Restore or reconnect the project, then redeploy the GitHub Pages site.`
  }
  return `Could not load ${resourceName}: ${message || 'check the Supabase private-membership migration and access policies.'}`
}

async function addSignedMediaUrls(items) {
  return Promise.all(items.map(async item => {
    const { data, error } = await supabase.storage.from(STORAGE_BUCKET).createSignedUrl(item.storage_path, 3600)
    if (error) throw error
    return { ...item, signed_url: data.signedUrl }
  }))
}

function AddForm({ placeholder, onAdd, withIcon }) {
  const [name, setName] = useState('')
  const [icon, setIcon] = useState('📁')
  function submit(event) {
    event.preventDefault()
    if (!name.trim()) return
    onAdd(name.trim(), icon)
    setName('')
  }
  return (
    <form className="add" onSubmit={submit}>
      {withIcon && <select className="icon-select" value={icon} onChange={event => setIcon(event.target.value)} aria-label="Choose icon">
        {ICON_OPTIONS.map(([value, label]) => <option key={value} value={value}>{value} {label}</option>)}
      </select>}
      <input required placeholder={placeholder} value={name} onChange={event => setName(event.target.value)} />
      <button className="primary icon-button" type="submit" aria-label="Add" title="Add"><NavIcon name="add" /></button>
    </form>
  )
}

function useAdminSession() {
  const [session, setSession] = useState(null)
  const [isAdmin, setIsAdmin] = useState(false)
  const [isMember, setIsMember] = useState(false)
  const [authReady, setAuthReady] = useState(false)
  const [roleLoading, setRoleLoading] = useState(false)
  const [authMessage, setAuthMessage] = useState('')
  const [memberName, setMemberName] = useState('')
  const [adminEmail, setAdminEmail] = useState('')
  const [adminPassword, setAdminPassword] = useState('')
  const [passwordRecovery, setPasswordRecovery] = useState(false)

  useEffect(() => {
    if (!supabase) return

    supabase.auth.getSession().then(({ data, error }) => {
      if (error) {
        clearPersistedAuth()
        setSession(null)
        setAuthMessage(error.message)
        setAuthReady(true)
        return
      }
      setSession(data.session)
      setAuthReady(true)
    }).catch(() => {
      clearPersistedAuth()
      setSession(null)
      setAuthMessage('Could not restore your sign-in. Please sign in again.')
      setAuthReady(true)
    })

    const { data: subscription } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'SIGNED_OUT' || event === 'TOKEN_REFRESHED' && !nextSession) {
        clearPersistedAuth()
        setSession(null)
        setIsAdmin(false)
        setIsMember(false)
        setAuthReady(true)
        return
      }
      setSession(nextSession)
      setAuthReady(true)
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true)
    })
    return () => subscription.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    let active = true
    if (!session) {
      setIsAdmin(false)
      setIsMember(false)
      setRoleLoading(false)
      return () => { active = false }
    }
    setRoleLoading(true)
    Promise.all([supabase.rpc('is_admin'), supabase.rpc('is_member')]).then(async ([adminResult, memberResult]) => {
      if (adminResult.error || memberResult.error) throw adminResult.error || memberResult.error
      if (memberResult.data === true) {
        const { error } = await supabase.rpc('register_member', { p_display_name: session.user.user_metadata?.display_name || '' })
        if (error) throw error
      }
      if (active) {
        setIsAdmin(adminResult.data === true)
        setIsMember(memberResult.data === true)
        setRoleLoading(false)
        if (!memberResult.data) setAuthMessage('This email is not approved yet. Contact the administrator for access.')
      }
    }).catch(error => {
      if (active) {
        setIsAdmin(false)
        setIsMember(false)
        setAuthMessage(`Could not verify account access: ${error.message}`)
        setRoleLoading(false)
      }
    })
    return () => { active = false }
  }, [session])

  async function signIn(event, adminOnly = false) {
    event.preventDefault()
    setAuthMessage('')
    const email = adminEmail.trim().toLowerCase()
    if (!adminOnly) {
      const { data: approved, error: approvalError } = await supabase.rpc('prepare_member_sign_in', {
        p_display_name: memberName.trim(),
        p_email: email
      })
      if (approvalError) {
        setAuthMessage(`Could not check approval status: ${approvalError.message}`)
        return
      }
      if (approved !== true) {
        setAuthMessage(approved === false
          ? 'Admin Vinoth Kumar has not added you as an approved user. Your request is saved for admin review.'
          : 'Could not confirm approval status. Please contact Admin Vinoth Kumar.')
        return
      }
    }

    const { error } = await supabase.auth.signInWithPassword({ email, password: adminPassword })
    if (error) {
      setAuthMessage(`Sign-in failed: ${error.message}`)
      return
    }
    const { data, error: roleError } = await supabase.rpc(adminOnly ? 'is_admin' : 'is_member')
    if (roleError || data !== true) {
      await supabase.auth.signOut()
      setAuthMessage(roleError ? roleError.message : adminOnly ? 'This account is not an administrator.' : 'This email is not approved yet. Contact the administrator for access.')
      return
    }
    const { error: historyError } = await supabase.rpc('record_member_login')
    setAdminPassword('')
    setAuthMessage(historyError ? `Signed in, but login history could not be recorded: ${historyError.message}` : '')
  }

  async function signUp(event) {
    event.preventDefault()
    setAuthMessage('')
    const email = adminEmail.trim().toLowerCase()
    const redirectTo = new URL(import.meta.env.BASE_URL, window.location.origin).toString()
    const { data, error } = await supabase.auth.signUp({
      email,
      password: adminPassword,
      options: { data: { display_name: memberName.trim() }, emailRedirectTo: redirectTo }
    })
    if (error) {
      setAuthMessage(/database error saving new user/i.test(error.message)
        ? 'Account creation failed. Confirm the email is approved by an admin, then try again.'
        : error.message)
      return
    }
    setAdminPassword('')
    if (!data.session) {
      setAuthMessage('Account created. Verify your email using the newest confirmation message, then sign in.')
    } else {
      setAuthMessage('')
    }
  }

  async function signOut() {
    const { error } = await supabase.auth.signOut()
    if (error) {
      setAuthMessage(`Sign-out failed: ${error.message}`)
      return false
    }
    setAuthMessage('')
    return true
  }

  async function sendPasswordReset() {
    setAuthMessage('')
    const email = adminEmail.trim().toLowerCase()
    if (!email) { setAuthMessage('Enter your email first.'); return }
    const redirectTo = new URL(import.meta.env.BASE_URL, window.location.origin).toString()
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo })
    setAuthMessage(error ? error.message : 'Password reset email sent. Open the newest reset email to continue.')
  }

  return { session, isAdmin, isMember, authReady, roleLoading, authMessage, setAuthMessage, signIn, signUp, signOut, sendPasswordReset, memberName, setMemberName, adminEmail, setAdminEmail, adminPassword, setAdminPassword, passwordRecovery, setPasswordRecovery }
}

function PasswordRecovery({ onComplete }) {
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event) {
    event.preventDefault()
    setMessage('')
    if (password.length < 8) { setMessage('Use at least 8 characters for your password.'); return }
    if (password !== confirmPassword) { setMessage('The passwords do not match.'); return }
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password })
    setBusy(false)
    if (error) { setMessage(error.message); return }
    onComplete()
  }

  return (
    <main className="login">
      <h1>Set admin password</h1>
      <form onSubmit={submit}>
        <input type="password" autoComplete="new-password" minLength={8} required placeholder="New password" value={password} onChange={event => setPassword(event.target.value)} />
        <input type="password" autoComplete="new-password" minLength={8} required placeholder="Confirm new password" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} />
        <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
      </form>
      {message && <Notice message={message} onDismiss={() => setMessage('')} />}
    </main>
  )
}

function Notice({ message, onDismiss, tone = 'error' }) {
  return (
    <div className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <span className="notice-mark" aria-hidden="true">{tone === 'error' ? '!' : '✓'}</span>
      <p>{message}</p>
      <button className="notice-close" type="button" aria-label="Dismiss message" onClick={onDismiss}>×</button>
    </div>
  )
}

function LoadingState({ label }) {
  return <div className="loading-state" role="status"><span className="loading-spinner" aria-hidden="true" />{label}</div>
}

function Home({ onOpen, isAdmin }) {
  const [cats, setCats] = useState([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const load = async () => {
    setLoading(true)
    try {
      const { data, error: loadError } = await supabase.from('categories').select('*, albums(count)').order('created_at')
      setCats(data || [])
      if (loadError) setError(getSupabaseLoadError(loadError, 'memories'))
    } catch (loadError) {
      setCats([])
      setError(getSupabaseLoadError(loadError, 'memories'))
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { load() }, [])
  const albumTotal = cats.reduce((total, category) => total + (category.albums?.[0]?.count || 0), 0)
  async function add(name, icon) {
    const { error: addError } = await supabase.from('categories').insert({ name, icon })
    if (addError) { setError(addError.message); return }
    await load()
  }
  async function remove(category) {
    if (!confirm(`Delete "${category.name}" and its albums?`)) return
    const { data: albums, error: albumsError } = await supabase.from('albums').select('id').eq('category_id', category.id)
    if (albumsError) { setError(albumsError.message); return }
    const mediaError = await removeAlbumFiles(albums.map(album => album.id))
    if (mediaError) { setError(mediaError.message); return }
    const { error: deleteError } = await supabase.from('categories').delete().eq('id', category.id)
    if (deleteError) { setError(deleteError.message); return }
    await load()
  }
  return (
    <>
      <section className="home-hero">
        <div className="hero-copy">
          <p className="eyebrow"><span className="status-dot" /> THE LIFARO ARCHIVE <span className="eyebrow-rule" /> VOL. 01</p>
          <h1>Our life,<br /><em>in moments.</em></h1>
          <p className="hero-caption">Trips, celebrations, family, and the everyday bits in between.</p>
        </div>
        <aside className="archive-stamp" aria-label={`${cats.length} collections in the archive`}>
          <span className="stamp-label">MEMORY INDEX</span>
          <strong>{loading ? '··' : String(cats.length).padStart(2, '0')}</strong>
          <span className="stamp-footer">COLLECTIONS <span>✳</span></span>
        </aside>
      </section>
      <div className="section-heading">
        <div><p className="eyebrow">THE MEMORY INDEX</p><h2>All the good bits</h2></div>
        <span className="section-count">{loading ? 'Loading collections…' : `${cats.length} collections / ${albumTotal} albums`}</span>
      </div>
      {loading ? <LoadingState label="Gathering your collections…" /> : (
        <div className="grid">
          {cats.map((c, index) => (
            <div key={c.id} className="tile" onClick={() => onOpen(c)} role="button" tabIndex={0} onKeyDown={e => e.key === 'Enter' && onOpen(c)}>
              <span className="tile-index">COLLECTION / {String(index + 1).padStart(2, '0')}</span>
              <span className="emoji" aria-hidden="true">{c.icon}</span>
              <strong className="tile-title">{c.name}</strong>
              <span className="tile-meta">{String(c.albums?.[0]?.count || 0).padStart(2, '0')} albums <span>↗</span></span>
              {isAdmin && <button className="x" aria-label={`Delete ${c.name}`} onClick={event => { event.stopPropagation(); remove(c) }}>Delete</button>}
            </div>
          ))}
        </div>
      )}
      {isAdmin && <><h3>Add a category</h3><AddForm withIcon placeholder="Category name" onAdd={add} /></>}
      {error && <Notice message={error} onDismiss={() => setError('')} />}
      {!loading && !cats.length && !error && <p className="muted">No categories yet.</p>}
    </>
  )
}

function Category({ cat, onBack, isAdmin }) {
  const [albums, setAlbums] = useState([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [selectedAlbum, setSelectedAlbum] = useState(null)
  const load = async () => {
    setLoading(true)
    try {
      const { data, error: loadError } = await supabase.from('albums').select('*').eq('category_id', cat.id).order('created_at')
      setAlbums(data || [])
      if (loadError) setError(getSupabaseLoadError(loadError, 'albums'))
    } catch (loadError) {
      setAlbums([])
      setError(getSupabaseLoadError(loadError, 'albums'))
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { load() }, [cat.id])
  async function add(name, icon) {
    const { error: addError } = await supabase.from('albums').insert({ name, icon, category_id: cat.id })
    if (addError) { setError(addError.message); return }
    await load()
  }
  async function remove(album) {
    if (!confirm(`Delete album "${album.name}" and its media?`)) return
    const mediaError = await removeAlbumFiles([album.id])
    if (mediaError) { setError(mediaError.message); return }
    const { error: deleteError } = await supabase.from('albums').delete().eq('id', album.id)
    if (deleteError) { setError(deleteError.message); return }
    if (selectedAlbum?.id === album.id) setSelectedAlbum(null)
    await load()
  }

  if (selectedAlbum) return <AlbumView album={selectedAlbum} isAdmin={isAdmin} onBack={() => setSelectedAlbum(null)} />

  return (
    <>
      <button className="link" onClick={onBack}>Back to all memories</button>
      <div className="collection-heading">
        <span className="collection-icon" aria-hidden="true">{cat.icon}</span>
        <div><p className="eyebrow">COLLECTION</p><h1>{cat.name}</h1></div>
        <span className="section-count">{loading ? 'Loading albums…' : `${albums.length} albums`}</span>
      </div>
      {loading ? <LoadingState label="Finding the albums…" /> : (
        <div className="grid">
          {albums.map((album, index) => (
            <div key={album.id} className="tile" onClick={() => setSelectedAlbum(album)} role="button" tabIndex={0} onKeyDown={event => event.key === 'Enter' && setSelectedAlbum(album)}>
              <span className="tile-index">ALBUM / {String(index + 1).padStart(2, '0')}</span>
              <span className="emoji" aria-hidden="true">{album.icon || '📁'}</span>
              <strong className="tile-title">{album.name}</strong>
              <span className="tile-meta">OPEN ALBUM <span>↗</span></span>
              {isAdmin && <button className="x" aria-label={`Delete ${album.name}`} onClick={event => { event.stopPropagation(); remove(album) }}>Delete</button>}
            </div>
          ))}
        </div>
      )}
      {isAdmin && <><h3>Add an album</h3><AddForm withIcon placeholder="Album name" onAdd={add} /></>}
      {error && <Notice message={error} onDismiss={() => setError('')} />}
      {!loading && !albums.length && !error && <p className="muted">No albums yet.</p>}
    </>
  )
}

function AlbumView({ album, onBack, isAdmin }) {
  const [media, setMedia] = useState([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [uploadProgress, setUploadProgress] = useState('')
  const [loading, setLoading] = useState(true)
  const [selectedFiles, setSelectedFiles] = useState([])
  const [description, setDescription] = useState('')
  const [takenOn, setTakenOn] = useState('')
  const [selectedVideoIndex, setSelectedVideoIndex] = useState(-1)
  const touchStartY = useRef(null)

  async function load() {
    setLoading(true)
    try {
      const { data, error: loadError } = await supabase.from('media').select('*').eq('album_id', album.id)
        .order('taken_on', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })
      if (loadError) throw loadError
      setMedia(await addSignedMediaUrls(data || []))
    } catch (loadError) {
      setMedia([])
      setError(getSupabaseLoadError(loadError, 'photos or videos'))
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { load() }, [album.id])

  async function upload(event) {
    event.preventDefault()
    const files = selectedFiles
    if (!files.length) return
    setBusy(true)
    for (const [fileIndex, file] of files.entries()) {
      if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) {
        setError(`${file.name} is not an image or video.`)
        continue
      }
      if (file.size > MAX_UPLOAD_SIZE) {
        setError(`${file.name} is larger than the 250 MB limit.`)
        continue
      }
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
      const storagePath = `${album.id}/${crypto.randomUUID()}-${safeName}`
      setUploadProgress(`Uploading ${fileIndex + 1} of ${files.length}…`)
      try {
        await uploadMediaFile(file, storagePath, (uploaded, total) => {
          setUploadProgress(`Uploading ${fileIndex + 1} of ${files.length} · ${Math.round(uploaded / total * 100)}%`)
        })
      } catch (uploadError) {
        setError(`${file.name}: ${getUploadErrorMessage(uploadError, file)}`)
        continue
      }
      const { error: rowError } = await supabase.from('media').insert({
        album_id: album.id,
        file_name: file.name,
        description: description.trim(),
        taken_on: takenOn || null,
        storage_path: storagePath,
        media_type: file.type.startsWith('video/') ? 'video' : 'image',
        mime_type: file.type
      })
      if (rowError) {
        await supabase.storage.from(STORAGE_BUCKET).remove([storagePath])
        setError(rowError.message)
      }
    }
    setBusy(false)
    setUploadProgress('')
    setSelectedFiles([])
    setDescription('')
    setTakenOn('')
    await load()
  }

  async function remove(item) {
    if (!confirm(`Delete "${item.file_name}"?`)) return
    const { error: rowError } = await supabase.from('media').delete().eq('id', item.id)
    if (rowError) { setError(rowError.message); return }
    const { error: storageError } = await supabase.storage.from(STORAGE_BUCKET).remove([item.storage_path])
    if (storageError) setError(`Media record deleted, but its file could not be removed: ${storageError.message}`)
    await load()
  }

  const videos = media.filter(item => item.media_type === 'video')
  function moveVideo(direction) {
    setSelectedVideoIndex(index => Math.min(videos.length - 1, Math.max(0, index + direction)))
  }

  useEffect(() => {
    if (selectedVideoIndex < 0) return
    function handleKeyDown(event) {
      if (event.key === 'Escape') setSelectedVideoIndex(-1)
      if (event.key === 'ArrowUp') moveVideo(1)
      if (event.key === 'ArrowDown') moveVideo(-1)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [selectedVideoIndex, videos.length])

  return (
    <section>
      <button className="link" onClick={onBack}>Back to albums</button>
      <div className="album-heading"><p className="eyebrow">PHOTO JOURNAL <span className="eyebrow-rule" /> {new Date().getFullYear()}</p><h1>{album.name}</h1><p className="hero-caption">A little more of the story.</p></div>
      {isAdmin && <form className="media-upload" onSubmit={upload}>
        <label className="upload-field"><span>Description</span><input value={description} onChange={event => setDescription(event.target.value)} placeholder="What happened in this moment?" disabled={busy} /></label>
        <label className="upload-field upload-date"><span>Date taken</span><input type="date" value={takenOn} onChange={event => setTakenOn(event.target.value)} disabled={busy} /></label>
        <label className="upload-button primary">{selectedFiles.length ? `${selectedFiles.length} file${selectedFiles.length === 1 ? '' : 's'} selected` : 'Choose photos or videos'}<input type="file" accept="image/*,video/*" multiple disabled={busy} onChange={event => { setSelectedFiles(Array.from(event.target.files || [])); event.target.value = '' }} /></label>
        <button className="primary" type="submit" disabled={busy || !selectedFiles.length}>{busy ? uploadProgress || 'Uploading…' : 'Upload'}</button>
      </form>}
      {error && <Notice message={error} onDismiss={() => setError('')} />}
      {loading ? <LoadingState label="Opening the album…" /> : (
        <>
          {!media.length && !error && <p className="muted">No photos or videos yet.</p>}
          <div className="media-grid">
            {media.map(item => {
              const url = item.signed_url
              return (
                <figure className="media-item" key={item.id}>
                  <div className="media-preview">
                    {item.media_type === 'video' ? <video src={url} controls preload="metadata" /> : <img src={url} alt={item.description || item.file_name} loading="lazy" />}
                  </div>
                  <figcaption>
                    <div className="media-details">
                      <strong>{item.description || item.file_name}</strong>
                      {item.description && <span className="media-filename">{item.file_name}</span>}
                      {item.taken_on && <time dateTime={item.taken_on}>{new Date(`${item.taken_on}T00:00:00`).toLocaleDateString()}</time>}
                    </div>
                    <div className="media-actions">
                      {item.media_type === 'video' && <button type="button" className="icon-button subtle-icon" aria-label="View video" title="View video" onClick={() => setSelectedVideoIndex(videos.findIndex(video => video.id === item.id))}><NavIcon name="play" /></button>}
                      {isAdmin && <button className="icon-button subtle-icon danger-icon" aria-label={`Delete ${item.file_name}`} title="Delete media" onClick={() => remove(item)}><NavIcon name="delete" /></button>}
                    </div>
                  </figcaption>
                </figure>
              )
            })}
          </div>
          {selectedVideoIndex >= 0 && videos[selectedVideoIndex] && (() => {
            const item = videos[selectedVideoIndex]
            const url = item.signed_url
            return <div className="video-viewer" role="dialog" aria-modal="true" aria-label="Video viewer"
              onWheel={event => {
                if (Math.abs(event.deltaY) < 10) return
                event.preventDefault()
                moveVideo(event.deltaY < 0 ? 1 : -1)
              }}
              onTouchStart={event => { touchStartY.current = event.touches[0].clientY }}
              onTouchEnd={event => {
                if (touchStartY.current === null) return
                const distance = touchStartY.current - event.changedTouches[0].clientY
                touchStartY.current = null
                if (Math.abs(distance) < 45) return
                moveVideo(distance > 0 ? 1 : -1)
              }}>
              <button className="video-close" type="button" aria-label="Close video viewer" onClick={() => setSelectedVideoIndex(-1)}>×</button>
              <video key={item.id} src={url} controls autoPlay playsInline />
              <p>{item.description || item.file_name}{item.taken_on && ` · ${new Date(`${item.taken_on}T00:00:00`).toLocaleDateString()}`}</p>
            </div>
          })()}
        </>
      )}
    </section>
  )
}

const NAV_ITEMS = [
  ['home', 'Home'],
  ['explore', 'Explore'],
  ['add', 'Create'],
  ['activity', 'Activity'],
  ['profile', 'Profile']
]

function NavIcon({ name }) {
  const paths = {
    home: 'M3 11l9-8 9 8v10h-6v-6H9v6H3z',
    explore: 'M11 4a7 7 0 100 14 7 7 0 000-14M16 16l5 5',
    add: 'M12 3a9 9 0 100 18 9 9 0 000-18M12 8v8M8 12h8',
    activity: 'M12 20S3 15 3 8.5C3 4 9 3 12 7c3-4 9-3 9 1.5C21 15 12 20 12 20z',
    profile: 'M12 4a4 4 0 100 8 4 4 0 000-8M5 21c0-8 14-8 14 0',
    comment: 'M4 5h16v12H9l-5 4z',
    edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 013 3L8 18l-4 1 1-4z',
    delete: 'M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m5 4v6m4-6v6',
    publish: 'M5 12h14M13 6l6 6-6 6',
    signout: 'M10 17l5-5-5-5m5 5H3m9-9h7a2 2 0 012 2v14a2 2 0 01-2 2h-7',
    reset: 'M3 12a9 9 0 101.8-5.4M3 4v5h5m4-2v5l3 2',
    close: 'M6 6l12 12M18 6L6 18',
    play: 'M8 5v14l11-7z'
  }
  return <svg aria-hidden="true" viewBox="0 0 24 24"><path d={paths[name]} /></svg>
}

function MemoryFeed({ categories, media, likes, comments, loading, isAdmin, showInteractions, selectedCategory, onOpenCategory, onClearCategory, onSignIn, onToggleLike, onAddComment, onEditMedia, onDeleteMedia, onDeleteComment }) {
  const [openComments, setOpenComments] = useState({})
  const [drafts, setDrafts] = useState({})
  const [editingId, setEditingId] = useState(null)
  const [editDescription, setEditDescription] = useState('')
  const [editDate, setEditDate] = useState('')
  const categoryPosts = selectedCategory ? media.filter(item => item.category_id === selectedCategory.id) : media
  const posts = selectedCategory ? categoryPosts : categoryPosts.slice(0, 20)

  async function submitComment(event, item) {
    event.preventDefault()
    const body = (drafts[item.id] || '').trim()
    if (!body) return
    const saved = await onAddComment(item, body)
    if (saved) setDrafts(value => ({ ...value, [item.id]: '' }))
  }

  function startEditing(item) {
    setEditingId(item.id)
    setEditDescription(item.description || '')
    setEditDate(item.taken_on || '')
  }

  async function saveEdit(event, item) {
    event.preventDefault()
    const saved = await onEditMedia(item, editDescription.trim(), editDate || null)
    if (saved) setEditingId(null)
  }

  return (
    <div className="memory-feed">
      <div className="story-row" aria-label="Memory collections">
        {categories.map(category => (
          <button className="story" key={category.id} onClick={() => onOpenCategory(category)}>
            <span className="story-ring"><span>{category.icon || '📁'}</span></span>
            <span className="story-label">{category.name}</span>
            {category.description && <small className="story-description">{category.description}</small>}
          </button>
        ))}
      </div>
      {selectedCategory && <div className="collection-heading">
        <span className="collection-icon" aria-hidden="true">{selectedCategory.icon || '📁'}</span>
        <div><p className="eyebrow">CATEGORY</p><h1>{selectedCategory.name}</h1>{selectedCategory.description && <p className="category-description">{selectedCategory.description}</p>}</div>
        <button className="link category-back" onClick={onClearCategory}>All posts</button>
      </div>}
      {!showInteractions && <p className="signin-prompt">Sign in from <button type="button" onClick={onSignIn}>Profile</button> to see likes and comments.</p>}
      {loading ? <LoadingState label="Opening your memories…" /> : posts.length ? posts.map(item => {
        const url = item.signed_url
        const category = categories.find(value => value.id === item.category_id)
        return (
          <article className="memory-post" key={item.id}>
            <div className="post-head">
              <button className="post-author" onClick={() => category && onOpenCategory(category)}>
                <span className="post-avatar">{category?.icon || '📸'}</span>
                <span><strong>{category?.name || 'My Memories'}</strong><small>{item.taken_on ? new Date(`${item.taken_on}T00:00:00`).toLocaleDateString() : 'The Lifaro Archive'}</small></span>
              </button>
              {isAdmin && <div className="post-admin-actions">
                <button className="icon-button subtle-icon" aria-label={`Edit ${item.file_name}`} title="Edit memory" onClick={() => startEditing(item)}><NavIcon name="edit" /></button>
                <button className="icon-button subtle-icon danger-icon" aria-label={`Delete ${item.file_name}`} title="Delete memory" onClick={() => onDeleteMedia(item)}><NavIcon name="delete" /></button>
              </div>}
            </div>
            <div className="post-media">
              {item.media_type === 'video' ? <video src={url} controls preload="metadata" /> : <img src={url} alt={item.description || item.file_name} />}
            </div>
            {showInteractions && <div className="post-actions">
              <button aria-label={`${likes[item.id]?.liked ? 'Unlike' : 'Like'} · ${likes[item.id]?.count || 0} likes`} aria-pressed={Boolean(likes[item.id]?.liked)} className={likes[item.id]?.liked ? 'liked' : ''} onClick={() => onToggleLike(item)}><NavIcon name="activity" /></button>
              <span className="like-count">{likes[item.id]?.count || 0}</span>
              <button aria-label={`Comments · ${comments[item.id]?.length || 0}`} aria-expanded={Boolean(openComments[item.id])} onClick={() => setOpenComments(value => ({ ...value, [item.id]: !value[item.id] }))}><NavIcon name="comment" /></button>
              <span className="comment-count">{comments[item.id]?.length || 0}</span>
            </div>}
            <p className="post-caption"><strong>My Memories</strong> {item.description || item.file_name}</p>
            {editingId === item.id && <form className="post-edit-form" onSubmit={event => saveEdit(event, item)}>
              <textarea aria-label="Edit memory story" rows="2" value={editDescription} onChange={event => setEditDescription(event.target.value)} />
              <input aria-label="Edit date taken" type="date" value={editDate} onChange={event => setEditDate(event.target.value)} />
              <button className="icon-button" type="submit" aria-label="Save changes" title="Save changes"><NavIcon name="publish" /></button>
              <button className="icon-button subtle-icon" type="button" aria-label="Cancel edit" title="Cancel" onClick={() => setEditingId(null)}>×</button>
            </form>}
            {showInteractions && openComments[item.id] && <div className="post-comments">
              {(comments[item.id] || []).map(comment => <p className="comment" key={comment.id}>
                <span><strong>{comment.author_name || 'Guest'}</strong> {comment.body}</span>
                {isAdmin && <button className="icon-button subtle-icon danger-icon comment-delete" aria-label="Delete comment" title="Delete comment" onClick={() => onDeleteComment(comment)}><NavIcon name="delete" /></button>}
              </p>)}
              {!comments[item.id]?.length && <p className="muted comment-empty">No comments yet. Start the conversation.</p>}
              <form className="comment-form" onSubmit={event => submitComment(event, item)}>
                <input aria-label="Write a comment" maxLength={1000} placeholder="Add a comment…" value={drafts[item.id] || ''} onChange={event => setDrafts(value => ({ ...value, [item.id]: event.target.value }))} />
                <button className="icon-button" type="submit" aria-label="Post comment" title="Post comment" disabled={!(drafts[item.id] || '').trim()}><NavIcon name="publish" /></button>
              </form>
            </div>}
          </article>
        )
      }) : (
        <div className="empty-state">
          <span>📷</span>
          <h2>{selectedCategory ? 'No posts in this category yet' : 'No memories yet'}</h2>
          <p>{selectedCategory ? 'Posts added to this category will appear here.' : 'Moments will appear here as soon as they are added.'}</p>
        </div>
      )}
    </div>
  )
}

function ExploreGrid({ media, loading, onOpenCategory }) {
  const [query, setQuery] = useState('')
  const filtered = media.filter(item => `${item.description || ''} ${item.file_name}`.toLowerCase().includes(query.toLowerCase()))
  return (
    <div className="explore-view">
      <label className="search-box"><NavIcon name="explore" /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search your memories" /></label>
      {loading ? <LoadingState label="Finding memories…" /> : (
        <div className="explore-grid">
          {filtered.map(item => {
            const url = item.signed_url
            return (
              <button className="explore-media" key={item.id} onClick={() => onOpenCategory(item.category_id)} aria-label={item.description || item.file_name}>
                {item.media_type === 'video' ? <video src={url} muted preload="metadata" /> : <img src={url} alt={item.description || item.file_name} loading="lazy" />}
                {item.media_type === 'video' && <span className="video-badge">▶</span>}
              </button>
            )
          })}
        </div>
      )}
      {!loading && !filtered.length && <p className="muted empty-copy">No matching memories.</p>}
    </div>
  )
}

function CreateMemory({ categories, isAdmin, onCreated, setTab }) {
  const [categoryId, setCategoryId] = useState('')
  const [file, setFile] = useState(null)
  const [description, setDescription] = useState('')
  const [takenOn, setTakenOn] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (!categoryId && categories.length) setCategoryId(categories[0].id)
  }, [categories, categoryId])

  if (!isAdmin) return (
    <div className="empty-state">
      <span>🔒</span>
      <h2>Admin access required</h2>
      <p>Sign in on your profile to add a new memory.</p>
      <button className="soft-button" onClick={() => setTab('profile')}>Open profile</button>
    </div>
  )

  async function uploadMemory(event) {
    event.preventDefault()
    if (!file || !categoryId) return
    setBusy(true)
    setMessage('')
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const storagePath = `${categoryId}/${crypto.randomUUID()}-${safeName}`
    let uploaded = false
    try {
      await uploadMediaFile(file, storagePath, () => {})
      uploaded = true
      const { error } = await supabase.from('media').insert({
        category_id: categoryId,
        file_name: file.name,
        description: description.trim(),
        taken_on: takenOn || null,
        storage_path: storagePath,
        media_type: file.type.startsWith('video/') ? 'video' : 'image',
        mime_type: file.type
      })
      if (error) throw error
      setFile(null)
      setDescription('')
      setTakenOn('')
      setMessage('Memory posted.')
      await onCreated()
      setTab('home')
    } catch (error) {
      if (uploaded) {
        const { error: cleanupError } = await supabase.storage.from(STORAGE_BUCKET).remove([storagePath])
        setMessage(cleanupError ? `${error.message}. Uploaded file cleanup failed: ${cleanupError.message}` : error.message)
      } else {
        setMessage(error.message)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="create-form" onSubmit={uploadMemory}>
      <label className="create-photo">
        {file ? <span>{file.type.startsWith('video/') ? '🎬' : '📷'} {file.name}</span> : <><span className="create-plus">＋</span><strong>Choose photo or video</strong></>}
        <input type="file" accept="image/*,video/*" onChange={event => setFile(event.target.files?.[0] || null)} />
      </label>
      <label><span>Category</span><select value={categoryId} onChange={event => setCategoryId(event.target.value)} required>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
      <label><span>Date</span><input type="date" value={takenOn} onChange={event => setTakenOn(event.target.value)} /></label>
      <label><span>Story</span><textarea rows="4" value={description} onChange={event => setDescription(event.target.value)} placeholder="Tell the story" /></label>
      {message && <Notice message={message} tone={message === 'Memory posted.' ? 'success' : 'error'} onDismiss={() => setMessage('')} />}
      {!categories.length && <p className="muted">Create a category from Profile before posting.</p>}
      <button className="primary wide-button" type="submit" disabled={busy || !file || !categoryId}>{busy ? 'Posting…' : 'Post memory'}</button>
    </form>
  )
}

function AccessGate({ session, roleLoading, authMessage, setAuthMessage, adminEmail, setAdminEmail, adminPassword, setAdminPassword, memberName, setMemberName, signIn, signOut }) {
  const [role, setRole] = useState('user')

  function changeRole(event) {
    setRole(event.target.value)
    setAuthMessage('')
  }

  return (
    <div className="insta-app gate-app">
      <header className="app-header"><span className="wordmark">My Memories</span></header>
      <main className="app-main">
        <section className="access-panel">
          <span className="access-mark">M</span>
          <h1>Sign in to My Memories</h1>
          <p>Approved users sign in with the password provided by Admin Vinoth Kumar. Contact the administrator personally if you need access or a password.</p>
          {session && !roleLoading && <p className="access-denied">This account is not approved to view the archive. Contact the administrator or sign out.</p>}
          {authMessage && <Notice message={authMessage} onDismiss={() => setAuthMessage('')} />}
          <label className="access-role">
            <span>Role</span>
            <select value={role} onChange={changeRole}>
              <option value="user">User</option>
              <option value="admin">Admin</option>
            </select>
          </label>
          {role === 'user' && <form className="profile-login" onSubmit={event => signIn(event, false)}>
            <input value={memberName} onChange={event => setMemberName(event.target.value)} placeholder="Your name" autoComplete="name" aria-label="Your name" maxLength={80} required />
            <input type="email" value={adminEmail} onChange={event => setAdminEmail(event.target.value)} placeholder="Approved email" autoComplete="email" aria-label="Approved email" required />
            <input type="password" value={adminPassword} onChange={event => setAdminPassword(event.target.value)} placeholder="Password from admin" autoComplete="current-password" aria-label="Password from admin" required />
            <button className="primary wide-button" type="submit">Check approval and sign in</button>
          </form>}
          {role === 'admin' && <form className="profile-login" onSubmit={event => signIn(event, true)}>
            <input type="email" value={adminEmail} onChange={event => setAdminEmail(event.target.value)} placeholder="Admin email" autoComplete="username" aria-label="Admin email" required />
            <input type="password" value={adminPassword} onChange={event => setAdminPassword(event.target.value)} placeholder="Password" autoComplete="current-password" aria-label="Password" required />
            <button className="primary wide-button" type="submit">Admin sign in</button>
          </form>}
          {session && <button className="soft-button access-signout" onClick={signOut}><NavIcon name="signout" /> Sign out</button>}
        </section>
      </main>
    </div>
  )
}

function ProfileAuth({ adminEmail, setAdminEmail, adminPassword, setAdminPassword, memberName, setMemberName, signIn, signUp, sendPasswordReset, onRequestAccess }) {
  const [mode, setMode] = useState('signin')
  const [requestMessage, setRequestMessage] = useState('')
  const [requestSent, setRequestSent] = useState(false)

  async function submitRequest(event) {
    event.preventDefault()
    const sent = await onRequestAccess(memberName.trim(), adminEmail.trim().toLowerCase(), requestMessage.trim())
    if (sent) setRequestSent(true)
  }

  return (
    <section className="profile-auth">
      <h3>Sign in for likes and comments</h3>
      <div className="access-modes" role="tablist" aria-label="Profile account options">
        <button type="button" className={mode === 'signin' ? 'active' : ''} onClick={() => setMode('signin')}>Sign in</button>
        <button type="button" className={mode === 'signup' ? 'active' : ''} onClick={() => setMode('signup')}>Create account</button>
        <button type="button" className={mode === 'request' ? 'active' : ''} onClick={() => setMode('request')}>Request access</button>
      </div>
      {mode === 'signin' && <form className="profile-login" onSubmit={signIn}>
        <input type="email" value={adminEmail} onChange={event => setAdminEmail(event.target.value)} placeholder="Email" autoComplete="username" aria-label="Email" required />
        <input type="password" value={adminPassword} onChange={event => setAdminPassword(event.target.value)} placeholder="Password" autoComplete="current-password" aria-label="Password" required />
        <div className="access-signin-actions">
          <button className="primary wide-button" type="submit">Sign in</button>
          <button className="icon-button subtle-icon" type="button" aria-label="Reset password" title="Reset password" onClick={sendPasswordReset}><NavIcon name="reset" /></button>
        </div>
      </form>}
      {mode === 'signup' && <form className="profile-login" onSubmit={signUp}>
        <input value={memberName} onChange={event => setMemberName(event.target.value)} placeholder="Your name" aria-label="Your name" maxLength={80} required />
        <input type="email" value={adminEmail} onChange={event => setAdminEmail(event.target.value)} placeholder="Approved email" autoComplete="email" aria-label="Approved email" required />
        <input type="password" value={adminPassword} onChange={event => setAdminPassword(event.target.value)} placeholder="Create password" autoComplete="new-password" aria-label="Create password" minLength={8} required />
        <button className="primary wide-button" type="submit">Create account</button>
      </form>}
      {mode === 'request' && (requestSent
        ? <p className="access-request-success">Request sent to Admin Vinoth Kumar.</p>
        : <form className="profile-login" onSubmit={submitRequest}>
          <input value={memberName} onChange={event => setMemberName(event.target.value)} placeholder="Your name" aria-label="Your name" maxLength={80} required />
          <input type="email" value={adminEmail} onChange={event => setAdminEmail(event.target.value)} placeholder="Email" autoComplete="email" aria-label="Email" required />
          <textarea value={requestMessage} onChange={event => setRequestMessage(event.target.value)} placeholder="Message (optional)" aria-label="Request message" maxLength={500} rows="3" />
          <button className="primary wide-button" type="submit">Send request</button>
        </form>)}
    </section>
  )
}

function AdminAccessPanel({ viewers, accessRequests, adminEmail, onAddViewer, onApproveRequest, onRemoveViewer }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [passwordEditEmail, setPasswordEditEmail] = useState('')
  const [passwordEditValue, setPasswordEditValue] = useState('')
  const [passwordSaving, setPasswordSaving] = useState(false)

  async function addViewer(event) {
    event.preventDefault()
    setError('')
    setSuccess('')
    try {
      const result = await onAddViewer(name.trim(), email.trim().toLowerCase(), password)
      setSuccess(result?.created
        ? 'Account created. Share the password privately.'
        : 'Password updated. Share it privately with the user.')
      setName('')
      setEmail('')
      setPassword('')
    } catch (addError) {
      setError(addError.message)
    }
  }

  async function updateViewerPassword(event, viewer) {
    event.preventDefault()
    setError('')
    setSuccess('')
    setPasswordSaving(true)
    try {
      const result = await onAddViewer(viewer.display_name || viewer.email, viewer.email, passwordEditValue)
      setSuccess(result?.created
        ? `Account created for ${viewer.email}. Share the password privately.`
        : `Password updated for ${viewer.email}. Share it privately.`)
      setPasswordEditEmail('')
      setPasswordEditValue('')
    } catch (updateError) {
      setError(updateError.message)
    } finally {
      setPasswordSaving(false)
    }
  }

  return (
    <section className="admin-access-panel">
      <h3>Approved users</h3>
      <p className="muted">Set a password here for an approved user. Share it privately; sign-in does not send OTP emails.</p>
      <form className="viewer-add-form" onSubmit={addViewer}>
        <input value={name} onChange={event => setName(event.target.value)} placeholder="User name" aria-label="User name" maxLength={80} required />
        <input type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="User email" aria-label="User email" required />
        <input type="password" value={password} onChange={event => setPassword(event.target.value)} placeholder="Temporary password (8+ characters)" aria-label="Temporary password" autoComplete="new-password" minLength={8} maxLength={128} required />
        <button className="icon-button primary" type="submit" aria-label="Approve and set password" title="Approve user and set password"><NavIcon name="add" /></button>
      </form>
      {error && <Notice message={error} onDismiss={() => setError('')} />}
      {success && <Notice message={success} tone="success" onDismiss={() => setSuccess('')} />}
      <div className="viewer-list">
        <div className="viewer-row">
          <span className="viewer-avatar">A</span>
          <span><strong>Administrator</strong><small>{adminEmail}</small></span>
        </div>
        {viewers.map(viewer => {
          const editingPassword = passwordEditEmail === viewer.email
          return <div className={`viewer-row${editingPassword ? ' viewer-row-editing' : ''}`} key={viewer.email}>
            <span className="viewer-avatar">{(viewer.display_name || viewer.email)[0].toUpperCase()}</span>
            <span><strong>{viewer.display_name || 'Approved member'}</strong><small>{viewer.email}</small></span>
            <div className="viewer-row-actions">
              <button className="viewer-password-toggle" type="button" onClick={() => {
                setError('')
                setSuccess('')
                setPasswordEditValue('')
                setPasswordEditEmail(editingPassword ? '' : viewer.email)
              }}>{editingPassword ? 'Cancel' : <><NavIcon name="edit" /> Change password</>}</button>
              <button className="icon-button subtle-icon danger-icon" aria-label={`Remove ${viewer.email}`} title="Remove approved user" onClick={() => onRemoveViewer(viewer)}><NavIcon name="delete" /></button>
            </div>
            {editingPassword && <form className="viewer-password-form" onSubmit={event => updateViewerPassword(event, viewer)}>
              <input type="password" value={passwordEditValue} onChange={event => setPasswordEditValue(event.target.value)} placeholder="New password (8+ characters)" aria-label={`New password for ${viewer.email}`} autoComplete="new-password" minLength={8} maxLength={128} required />
              <button className="icon-button primary" type="submit" aria-label="Save password" title="Save password" disabled={passwordSaving}><NavIcon name="publish" /></button>
              <button className="icon-button subtle-icon" type="button" aria-label="Cancel password change" title="Cancel" disabled={passwordSaving} onClick={() => {
                setPasswordEditEmail('')
                setPasswordEditValue('')
              }}><NavIcon name="close" /></button>
            </form>}
          </div>
        })}
        {!viewers.length && <p className="muted">No approved members yet.</p>}
      </div>
      <h3>Access requests <span className="request-count">{accessRequests.length}</span></h3>
      {accessRequests.length > 0 && <p className="muted">After approving a request, use the form above to set the user’s password and create their account.</p>}
      <div className="viewer-list">
        {accessRequests.map(request => <div className="request-row" key={request.id}>
          <div><strong>{request.display_name}</strong><small>{request.email}</small>{request.message && <p>{request.message}</p>}</div>
          <button className="icon-button primary" aria-label={`Approve ${request.email}`} title="Approve request" onClick={() => onApproveRequest(request)}><NavIcon name="publish" /></button>
        </div>)}
        {!accessRequests.length && <p className="muted">No pending requests.</p>}
      </div>
    </section>
  )
}

function formatBytes(value) {
  const bytes = Math.max(0, Number(value) || 0)
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let size = bytes / 1024
  let unitIndex = 0
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024
    unitIndex += 1
  }
  return `${size.toFixed(size < 10 ? 1 : 0)} ${units[unitIndex]}`
}

function AdminArchiveStatus({ loginHistory, storageUsage }) {
  const usedBytes = Number(storageUsage?.used_bytes) || 0
  const quotaBytes = Number(storageUsage?.quota_bytes) || 0
  const remainingBytes = Math.max(0, quotaBytes - usedBytes)

  return (
    <section className="admin-archive-status">
      <h3>Storage</h3>
      {storageUsage
        ? <p>{formatBytes(usedBytes)} used · {formatBytes(remainingBytes)} remaining of {formatBytes(quotaBytes)}</p>
        : <p className="muted">Storage usage is unavailable. Run the latest private membership SQL migration.</p>}
      <h3>Recent user logins</h3>
      <div className="viewer-list">
        {loginHistory.map(login => <div className="viewer-row" key={login.id}>
          <span className="viewer-avatar">{(login.user_name || login.user_email || '?')[0].toUpperCase()}</span>
          <span><strong>{login.user_name}</strong><small>{login.user_email}</small><small>{new Date(login.logged_in_at).toLocaleString()}</small></span>
        </div>)}
        {!loginHistory.length && <p className="muted">No successful sign-ins recorded yet.</p>}
      </div>
    </section>
  )
}

function CategoryManager({ categories, onAdd, onUpdate, onDelete }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [icon, setIcon] = useState('📁')
  const [editingId, setEditingId] = useState(null)
  const [editName, setEditName] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [editIcon, setEditIcon] = useState('📁')
  const [error, setError] = useState('')

  async function createCategory(event) {
    event.preventDefault()
    setError('')
    try {
      await onAdd(name.trim(), description.trim(), icon)
      setName('')
      setDescription('')
    } catch (createError) {
      setError(createError.message)
    }
  }

  function startEditing(category) {
    setEditingId(category.id)
    setEditName(category.name)
    setEditDescription(category.description || '')
    setEditIcon(category.icon || '📁')
  }

  async function saveCategory(event, category) {
    event.preventDefault()
    setError('')
    try {
      await onUpdate(category.id, {
        name: editName.trim(),
        description: editDescription.trim(),
        icon: editIcon
      })
      setEditingId(null)
    } catch (updateError) {
      setError(updateError.message)
    }
  }

  return (
    <section className="category-manager">
      <h3>Categories and events</h3>
      <p className="muted">Each category opens its posts. Add an event date or detail in the description.</p>
      <form className="category-create-form" onSubmit={createCategory}>
        <input value={name} onChange={event => setName(event.target.value)} placeholder="Category name (e.g. Diwali)" aria-label="Category name" maxLength={100} required />
        <textarea value={description} onChange={event => setDescription(event.target.value)} placeholder="Description (e.g. 11/8/2026)" aria-label="Category description" maxLength={500} rows="2" />
        <div className="category-form-actions">
          <select className="icon-select" value={icon} onChange={event => setIcon(event.target.value)} aria-label="Category icon">
            {ICON_OPTIONS.map(([value, label]) => <option key={value} value={value}>{value} {label}</option>)}
          </select>
          <button className="icon-button primary" type="submit" aria-label="Add category" title="Add category"><NavIcon name="add" /></button>
        </div>
      </form>
      {error && <Notice message={error} onDismiss={() => setError('')} />}
      <div className="category-admin-list">
        {categories.map(category => editingId === category.id
          ? <form className="category-admin-row category-edit-form" key={category.id} onSubmit={event => saveCategory(event, category)}>
            <input value={editName} onChange={event => setEditName(event.target.value)} aria-label="Edit category name" maxLength={100} required />
            <textarea value={editDescription} onChange={event => setEditDescription(event.target.value)} aria-label="Edit category description" maxLength={500} rows="2" />
            <div className="category-form-actions">
              <select className="icon-select" value={editIcon} onChange={event => setEditIcon(event.target.value)} aria-label="Edit category icon">
                {ICON_OPTIONS.map(([value, label]) => <option key={value} value={value}>{value} {label}</option>)}
              </select>
              <button className="icon-button" type="submit" aria-label="Save category" title="Save category"><NavIcon name="publish" /></button>
              <button className="icon-button subtle-icon" type="button" aria-label="Cancel edit" title="Cancel" onClick={() => setEditingId(null)}><NavIcon name="close" /></button>
            </div>
          </form>
          : <div className="category-admin-row" key={category.id}>
            <span className="category-admin-icon">{category.icon || '📁'}</span>
            <span className="category-admin-copy"><strong>{category.name}</strong><small>{category.description || 'No description'}</small></span>
            <button className="icon-button subtle-icon" aria-label={`Edit ${category.name}`} title="Edit category" onClick={() => startEditing(category)}><NavIcon name="edit" /></button>
            <button className="icon-button subtle-icon danger-icon" aria-label={`Delete ${category.name}`} title="Delete category and its posts" onClick={() => onDelete(category)}><NavIcon name="delete" /></button>
          </div>)}
        {!categories.length && <p className="muted">No categories yet.</p>}
      </div>
    </section>
  )
}

export default function App() {
  const [tab, setTab] = useState('home')
  const [categories, setCategories] = useState([])
  const [media, setMedia] = useState([])
  const [likes, setLikes] = useState({})
  const [likeEvents, setLikeEvents] = useState([])
  const [comments, setComments] = useState({})
  const [memberProfile, setMemberProfile] = useState(null)
  const [viewers, setViewers] = useState([])
  const [accessRequests, setAccessRequests] = useState([])
  const [loginHistory, setLoginHistory] = useState([])
  const [storageUsage, setStorageUsage] = useState(null)
  const [appError, setAppError] = useState('')
  const [loading, setLoading] = useState(true)
  const [selectedCategory, setSelectedCategory] = useState(null)
  const { session, isAdmin, isMember, authReady, roleLoading, authMessage, setAuthMessage, signIn, signUp, signOut, sendPasswordReset, memberName, setMemberName, adminEmail, setAdminEmail, adminPassword, setAdminPassword, passwordRecovery, setPasswordRecovery } = useAdminSession()

  async function loadInteractions() {
    if (!session || !isMember) {
      setLikes({})
      setLikeEvents([])
      setComments({})
      return true
    }
    const [countsResult, likesResult, commentsResult] = await Promise.all([
      supabase.rpc('memory_like_counts'),
      supabase.from('memory_likes').select('id, media_id, user_id, user_name, user_email, created_at').order('created_at', { ascending: false }),
      supabase.from('memory_comments').select('id, media_id, user_id, author_name, body, created_at').order('created_at')
    ])
    if (countsResult.error || likesResult.error || commentsResult.error) {
      setAppError('Could not load member interactions. Run supabase/private_membership.sql in the SQL Editor.')
      return false
    }

    const likesByMedia = {}
    for (const count of countsResult.data || []) {
      likesByMedia[count.media_id] = { count: Number(count.like_count), liked: false }
    }
    for (const like of likesResult.data || []) {
      const current = likesByMedia[like.media_id] || { count: 0, liked: false }
      if (like.user_id === session?.user?.id) current.liked = true
      likesByMedia[like.media_id] = current
    }
    const commentsByMedia = {}
    for (const comment of commentsResult.data || []) {
      if (!commentsByMedia[comment.media_id]) commentsByMedia[comment.media_id] = []
      commentsByMedia[comment.media_id].push(comment)
    }
    setLikes(likesByMedia)
    setLikeEvents(likesResult.data || [])
    setComments(commentsByMedia)
    setAppError('')
    return true
  }

  async function loadAll(quiet = false) {
    if (!quiet) setLoading(true)
    try {
      const [categoryResult, mediaResult] = await Promise.all([
        supabase.from('categories').select('*').order('created_at'),
        supabase.from('media').select('*')
          .order('taken_on', { ascending: false, nullsFirst: false })
          .order('created_at', { ascending: false })
      ])
      const loadError = categoryResult.error || mediaResult.error
      if (loadError) throw loadError
      setCategories(categoryResult.data || [])
      setMedia(await addSignedMediaUrls(mediaResult.data || []))
      if (session && isMember) {
        const profileResult = await supabase.from('member_profiles').select('user_id, email, display_name').eq('user_id', session.user.id).single()
        if (profileResult.error) throw profileResult.error
        setMemberProfile(profileResult.data)
      } else {
        setMemberProfile(null)
      }
      if (isAdmin) {
        const [viewersResult, requestsResult, loginHistoryResult, storageUsageResult] = await Promise.all([
          supabase.from('viewers').select('email, display_name').order('display_name'),
          supabase.from('access_requests').select('id, display_name, email, message, created_at').eq('status', 'pending').order('created_at'),
          supabase.from('member_login_history').select('id, user_email, user_name, logged_in_at').order('logged_in_at', { ascending: false }).limit(50),
          supabase.rpc('archive_storage_usage')
        ])
        if (viewersResult.error || requestsResult.error || loginHistoryResult.error || storageUsageResult.error) {
          throw viewersResult.error || requestsResult.error || loginHistoryResult.error || storageUsageResult.error
        }
        setViewers(viewersResult.data || [])
        setAccessRequests(requestsResult.data || [])
        setLoginHistory(loginHistoryResult.data || [])
        setStorageUsage(storageUsageResult.data?.[0] || null)
      } else {
        setViewers([])
        setAccessRequests([])
        setLoginHistory([])
        setStorageUsage(null)
      }
      await loadInteractions()
    } catch (error) {
      setAppError(getSupabaseLoadError(error, 'memories'))
    } finally {
      if (!quiet) setLoading(false)
    }
  }

  useEffect(() => { if (supabase && authReady && !roleLoading && isMember && session) loadAll() }, [authReady, roleLoading, isMember, session?.user?.id, isAdmin])
  useEffect(() => {
    if (isMember) return
    setCategories([])
    setMedia([])
    setMemberProfile(null)
    setViewers([])
    setAccessRequests([])
    setLoginHistory([])
    setStorageUsage(null)
    setLikes({})
    setLikeEvents([])
    setComments({})
  }, [isMember])
  useEffect(() => {
    if (!isMember || !session) return undefined
    const refreshTimer = window.setInterval(() => loadAll(true), 50 * 60 * 1000)
    return () => window.clearInterval(refreshTimer)
  }, [isMember, session?.user?.id, isAdmin])
  if (!supabase) return <main className="login"><h1>My Memories</h1><p className="muted">Supabase is not configured for this deployment yet.</p></main>
  if (passwordRecovery) return <PasswordRecovery onComplete={() => setPasswordRecovery(false)} />
  if (!authReady || roleLoading) return <div className="insta-app gate-app"><main className="app-main"><LoadingState label="Checking account access…" /></main></div>

  async function addCategory(name, description, icon) {
    const { error } = await supabase.from('categories').insert({ name, description, icon })
    if (error) throw error
    await loadAll()
  }

  async function updateCategory(categoryId, changes) {
    const { error } = await supabase.from('categories').update(changes).eq('id', categoryId)
    if (error) throw error
    setSelectedCategory(current => current?.id === categoryId ? { ...current, ...changes } : current)
    await loadAll()
  }

  async function deleteCategory(category) {
    if (!confirm(`Delete "${category.name}" and all its posts? This cannot be undone.`)) return
    const { data: posts, error: postsError } = await supabase.from('media').select('storage_path').eq('category_id', category.id)
    if (postsError) {
      setAppError(postsError.message)
      return
    }
    const paths = (posts || []).map(post => post.storage_path)
    if (paths.length) {
      const { error: storageError } = await supabase.storage.from(STORAGE_BUCKET).remove(paths)
      if (storageError) {
        setAppError(storageError.message)
        return
      }
    }
    const { error } = await supabase.from('categories').delete().eq('id', category.id)
    if (error) {
      setAppError(error.message)
      return
    }
    if (selectedCategory?.id === category.id) setSelectedCategory(null)
    await loadAll()
  }

  async function requestAccess(name, email, message) {
    const { error } = await supabase.from('access_requests').insert({
      display_name: name,
      email,
      message: message || null
    })
    if (error) {
      setAuthMessage(error.code === '23505' ? 'An access request for this email is already pending.' : error.message)
      return false
    }
    setAuthMessage('')
    return true
  }

  async function addViewer(name, email, password) {
    const { data, error } = await supabase.functions.invoke('admin-provision-user', {
      body: { displayName: name, email, password }
    })
    if (error) {
      if (error.name === 'FunctionsFetchError') {
        throw new Error('Cannot reach admin-provision-user. Deploy this Edge Function to the same Supabase project configured for the app, then try again.')
      }
      const response = error.context
      if (response instanceof Response) {
        const details = await response.json().catch(() => ({}))
        throw new Error(details.error || error.message)
      }
      throw error
    }
    if (data?.error) throw new Error(data.error)
    await loadAll()
    return data
  }

  async function approveRequest(request) {
    const { error: addError } = await supabase.from('viewers').upsert({ email: request.email, display_name: request.display_name }, { onConflict: 'email' })
    if (addError) {
      setAppError(addError.message)
      return
    }
    const { error: updateError } = await supabase.from('access_requests').update({ status: 'approved' }).eq('id', request.id)
    if (updateError) {
      setAppError(updateError.message)
      return
    }
    await loadAll()
  }

  async function removeViewer(viewer) {
    if (!confirm(`Remove access for ${viewer.email}?`)) return
    const { error } = await supabase.from('viewers').delete().eq('email', viewer.email)
    if (error) {
      setAppError(error.message)
      return
    }
    await loadAll()
  }

  async function toggleLike(item) {
    const currentLike = likes[item.id]?.liked
    const result = currentLike
      ? await supabase.from('memory_likes').delete().eq('media_id', item.id).eq('user_id', session.user.id)
      : await supabase.from('memory_likes').insert({ media_id: item.id, user_id: session.user.id })
    if (result.error) {
      setAppError(result.error.message)
      return false
    }
    return loadInteractions()
  }

  async function addComment(item, body) {
    const authorName = memberProfile?.display_name || 'Member'
    const { error } = await supabase.from('memory_comments').insert({
      media_id: item.id,
      user_id: session.user.id,
      author_name: authorName,
      body
    })
    if (error) {
      setAppError(error.message)
      return false
    }
    return loadInteractions()
  }

  async function deleteComment(comment) {
    if (!confirm('Delete this comment?')) return
    const { error } = await supabase.from('memory_comments').delete().eq('id', comment.id)
    if (error) {
      setAppError(error.message)
      return
    }
    await loadInteractions()
  }

  async function editMedia(item, description, takenOn) {
    const { error } = await supabase.from('media').update({ description, taken_on: takenOn }).eq('id', item.id)
    if (error) {
      setAppError(error.message)
      return false
    }
    await loadAll()
    return true
  }

  async function deleteMedia(item) {
    if (!confirm(`Delete "${item.file_name}"?`)) return
    const { error: storageError } = await supabase.storage.from(STORAGE_BUCKET).remove([item.storage_path])
    if (storageError) {
      setAppError(storageError.message)
      return
    }
    const { error } = await supabase.from('media').delete().eq('id', item.id)
    if (error) {
      setAppError(error.message)
      return
    }
    await loadAll()
  }

  const openCategoryById = categoryId => {
    const category = categories.find(item => item.id === categoryId)
    if (!category) return
    setSelectedCategory(category)
    setTab('home')
  }

  if (!isMember) return <AccessGate
    session={session}
    roleLoading={roleLoading}
    authMessage={authMessage}
    setAuthMessage={setAuthMessage}
    adminEmail={adminEmail}
    setAdminEmail={setAdminEmail}
    adminPassword={adminPassword}
    setAdminPassword={setAdminPassword}
    memberName={memberName}
    setMemberName={setMemberName}
    signIn={signIn}
    signOut={signOut}
  />

  return (
    <div className="insta-app">
      <header className="app-header">
        <button className="wordmark" onClick={() => { setSelectedCategory(null); setTab('home') }}>My Memories</button>
        <button className="header-action" aria-label="Sign out" title="Sign out" onClick={signOut}><NavIcon name="signout" /> Sign out</button>
      </header>
      {authMessage && <Notice message={authMessage} tone={/created|sent|verify/i.test(authMessage) ? 'success' : 'error'} onDismiss={() => setAuthMessage('')} />}
      {appError && <Notice message={appError} onDismiss={() => setAppError('')} />}
      <main className="app-main">
        {tab === 'home' && <MemoryFeed categories={categories} media={media} likes={likes} comments={comments} loading={loading} isAdmin={isAdmin} showInteractions={isMember} selectedCategory={selectedCategory} onOpenCategory={setSelectedCategory} onClearCategory={() => setSelectedCategory(null)} onSignIn={() => setTab('profile')} onToggleLike={toggleLike} onAddComment={addComment} onEditMedia={editMedia} onDeleteMedia={deleteMedia} onDeleteComment={deleteComment} />}
        {tab === 'explore' && <ExploreGrid media={media} loading={loading} onOpenCategory={openCategoryById} />}
        {tab === 'add' && <><h1 className="view-title">New post</h1><CreateMemory categories={categories} isAdmin={isAdmin} onCreated={loadAll} setTab={setTab} /></>}
        {tab === 'activity' && (
          <div className="activity-view">
            <h1 className="view-title">Activity</h1>
            <h3>Archive</h3>
            <div className="activity-item"><span className="activity-icon">📷</span><div><strong>{media.length} memories</strong><p>Photos and videos in the archive</p></div></div>
            <div className="activity-item"><span className="activity-icon">📁</span><div><strong>{categories.length} categories</strong><p>Events and moments in the archive</p></div></div>
            {isMember ? <>
              <h3>{isAdmin ? 'Member likes' : 'Your likes'} <span className="request-count">{likeEvents.length}</span></h3>
              <div className="likes-history">
              {likeEvents.map((like, index) => {
                const item = media.find(value => value.id === like.media_id)
                return <div className="like-history-row" key={like.id || `${like.media_id}-${index}`}>
                  <span className="like-history-icon"><NavIcon name="activity" /></span>
                  <div className="like-history-details">
                    <strong>{like.user_name || (like.user_id ? 'Member' : 'Previous anonymous like')}</strong>
                    {isAdmin && like.user_email && <small>{like.user_email}</small>}
                    <p>{item ? (item.description || item.file_name) : 'Memory'}</p>
                    <time dateTime={like.created_at}>{new Date(like.created_at).toLocaleString()}</time>
                  </div>
                </div>
              })}
              {!likeEvents.length && <p className="muted">No likes to show yet.</p>}
              </div>
            </> : <p className="signin-prompt">Sign in from <button type="button" onClick={() => setTab('profile')}>Profile</button> to see likes and comments.</p>}
          </div>
        )}
        {tab === 'profile' && (
          <div className="profile-view">
            <h1 className="view-title">Profile</h1>
            <div className="profile-summary">
              <span className="profile-avatar">{(memberProfile?.display_name || 'M').slice(0, 1).toUpperCase()}</span>
              <div className="profile-stats"><div><strong>{media.length}</strong><span>Posts</span></div><div><strong>{categories.length}</strong><span>Categories</span></div><div><strong>{isMember ? likeEvents.length : '—'}</strong><span>Likes</span></div></div>
            </div>
            <h2>{memberProfile?.display_name || (session?.user?.email ? 'My account' : 'My Memories')}</h2>
            {session?.user?.email && <p className="profile-email">{memberProfile?.email || session.user.email}</p>}
            {session && <p className="role-badge">{isAdmin ? 'Administrator' : isMember ? 'Approved member' : 'Public visitor'}</p>}
            <p className="profile-bio">Our life, in moments.</p>
            {session
              ? <button className="soft-button profile-auth-button" aria-label="Sign out" title="Sign out" onClick={signOut}><NavIcon name="signout" /> Sign out</button>
              : <ProfileAuth adminEmail={adminEmail} setAdminEmail={setAdminEmail} adminPassword={adminPassword} setAdminPassword={setAdminPassword} memberName={memberName} setMemberName={setMemberName} signIn={signIn} signUp={signUp} sendPasswordReset={sendPasswordReset} onRequestAccess={requestAccess} />}
            {isAdmin ? (
              <div className="profile-admin">
                <button className="soft-button icon-action" aria-label="Add memory" title="Add memory" onClick={() => setTab('add')}><NavIcon name="add" /> Add memory</button>
                <h3>Admin tools</h3>
                <CategoryManager categories={categories} onAdd={addCategory} onUpdate={updateCategory} onDelete={deleteCategory} />
                <AdminAccessPanel viewers={viewers} accessRequests={accessRequests} adminEmail={memberProfile?.email || session.user.email} onAddViewer={addViewer} onApproveRequest={approveRequest} onRemoveViewer={removeViewer} />
                <AdminArchiveStatus loginHistory={loginHistory} storageUsage={storageUsage} />
              </div>
            ) : null}
          </div>
        )}
      </main>
      <nav className="bottom-nav" aria-label="Main navigation">
        {NAV_ITEMS.map(([name, label]) => <button key={name} className={tab === name ? 'active' : ''} onClick={() => { setTab(name); setSelectedCategory(null) }} aria-label={label}><NavIcon name={name} /></button>)}
      </nav>
    </div>
  )
}
