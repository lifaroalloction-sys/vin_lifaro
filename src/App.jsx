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
  return `Could not load ${resourceName}. Public read access may not be enabled yet.`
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
      <button className="primary">Add</button>
    </form>
  )
}

function useAdminSession() {
  const [session, setSession] = useState(null)
  const [isAdmin, setIsAdmin] = useState(false)
  const [authMessage, setAuthMessage] = useState('')
  const [showAdminLogin, setShowAdminLogin] = useState(false)
  const [adminEmail, setAdminEmail] = useState('')
  const [adminPassword, setAdminPassword] = useState('')
  const [passwordRecovery, setPasswordRecovery] = useState(false)

  useEffect(() => {
    if (!supabase) return

    supabase.auth.getSession().then(({ data, error }) => {
      if (error) {
        clearPersistedAuth()
        setSession(null)
        return
      }
      setSession(data.session)
    }).catch(() => {
      clearPersistedAuth()
      setSession(null)
    })

    const { data: subscription } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'SIGNED_OUT' || event === 'TOKEN_REFRESHED' && !nextSession) {
        clearPersistedAuth()
        setSession(null)
        return
      }
      setSession(nextSession)
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true)
    })
    return () => subscription.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    let active = true
    if (!session) {
      setIsAdmin(false)
      return () => { active = false }
    }
    supabase.rpc('is_admin').then(({ data }) => {
      if (active) setIsAdmin(data === true)
    })
    return () => { active = false }
  }, [session])

  async function signIn(event) {
    event.preventDefault()
    setAuthMessage('')
    const email = adminEmail.trim().toLowerCase()
    const { error } = await supabase.auth.signInWithPassword({ email, password: adminPassword })
    if (error) {
      setAuthMessage(`Admin sign-in failed: ${error.message}`)
      return
    }
    const { data, error: roleError } = await supabase.rpc('is_admin')
    if (roleError || data !== true) {
      await supabase.auth.signOut()
      setAuthMessage('This account is not configured as the admin.')
      return
    }
    setAdminPassword('')
    setShowAdminLogin(false)
    setAuthMessage('')
  }

  async function signOut() {
    await supabase.auth.signOut()
  }

  async function sendPasswordReset() {
    setAuthMessage('')
    const email = adminEmail.trim().toLowerCase()
    if (!email) { setAuthMessage('Enter your admin email first.'); return }
    const redirectTo = new URL(import.meta.env.BASE_URL, window.location.origin).toString()
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo })
    setAuthMessage(error ? error.message : 'Password reset email sent. Open the newest reset email to continue.')
  }

  return { session, isAdmin, authMessage, setAuthMessage, signIn, signOut, showAdminLogin, setShowAdminLogin, adminEmail, setAdminEmail, adminPassword, setAdminPassword, sendPasswordReset, passwordRecovery, setPasswordRecovery }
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
      const { data, error: loadError } = await supabase.from('media').select('*').eq('album_id', album.id).order('created_at', { ascending: false })
      setMedia(data || [])
      if (loadError) setError(getSupabaseLoadError(loadError, 'photos or videos'))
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
              const url = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(item.storage_path).data.publicUrl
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
                      {item.media_type === 'video' && <button type="button" className="video-open" onClick={() => setSelectedVideoIndex(videos.findIndex(video => video.id === item.id))}>View video</button>}
                      {isAdmin && <button className="x" onClick={() => remove(item)}>Delete</button>}
                    </div>
                  </figcaption>
                </figure>
              )
            })}
          </div>
          {selectedVideoIndex >= 0 && videos[selectedVideoIndex] && (() => {
            const item = videos[selectedVideoIndex]
            const url = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(item.storage_path).data.publicUrl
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
    profile: 'M12 4a4 4 0 100 8 4 4 0 000-8M5 21c0-8 14-8 14 0'
  }
  return <svg aria-hidden="true" viewBox="0 0 24 24"><path d={paths[name]} /></svg>
}

function MemoryFeed({ categories, albums, media, loading, onOpenCategory }) {
  const [liked, setLiked] = useState({})
  const posts = media.slice(0, 20)
  return (
    <div className="memory-feed">
      <div className="story-row" aria-label="Memory collections">
        {categories.map(category => (
          <button className="story" key={category.id} onClick={() => onOpenCategory(category)}>
            <span className="story-ring"><span>{category.icon || '📁'}</span></span>
            <span>{category.name}</span>
          </button>
        ))}
      </div>
      {loading ? <LoadingState label="Opening your memories…" /> : posts.length ? posts.map(item => {
        const url = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(item.storage_path).data.publicUrl
        const album = albums.find(value => value.id === item.album_id)
        return (
          <article className="memory-post" key={item.id}>
            <div className="post-head">
              <button className="post-author" onClick={() => album && onOpenCategory(categories.find(c => c.id === album.category_id) || categories[0])}>
                <span className="post-avatar">{album?.icon || '📸'}</span>
                <span><strong>{album?.name || 'My Memories'}</strong><small>{item.taken_on ? new Date(`${item.taken_on}T00:00:00`).toLocaleDateString() : 'The Lifaro Archive'}</small></span>
              </button>
              <span className="post-more">•••</span>
            </div>
            <div className="post-media">
              {item.media_type === 'video' ? <video src={url} controls preload="metadata" /> : <img src={url} alt={item.description || item.file_name} />}
            </div>
            <div className="post-actions">
              <button aria-label="Like" className={liked[item.id] ? 'liked' : ''} onClick={() => setLiked(value => ({ ...value, [item.id]: !value[item.id] }))}><NavIcon name="activity" /></button>
              <span aria-label="Comment"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v12H9l-5 4z" /></svg></span>
              <span aria-label="Share"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 3L3 10l7 3 3 7zM10 13L21 3" /></svg></span>
              <span className="save-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-6-5-6 5z" /></svg></span>
            </div>
            <p className="post-caption"><strong>My Memories</strong> {item.description || item.file_name}</p>
          </article>
        )
      }) : (
        <div className="empty-state">
          <span>📷</span>
          <h2>No memories yet</h2>
          <p>Moments will appear here as soon as they are added.</p>
        </div>
      )}
    </div>
  )
}

function ExploreGrid({ media, loading, onOpenAlbum }) {
  const [query, setQuery] = useState('')
  const filtered = media.filter(item => `${item.description || ''} ${item.file_name}`.toLowerCase().includes(query.toLowerCase()))
  return (
    <div className="explore-view">
      <label className="search-box"><NavIcon name="explore" /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search your memories" /></label>
      {loading ? <LoadingState label="Finding memories…" /> : (
        <div className="explore-grid">
          {filtered.map(item => {
            const url = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(item.storage_path).data.publicUrl
            return (
              <button className="explore-media" key={item.id} onClick={() => onOpenAlbum(item.album_id)} aria-label={item.description || item.file_name}>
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

function CreateMemory({ albums, isAdmin, onCreated, setTab }) {
  const [albumId, setAlbumId] = useState('')
  const [file, setFile] = useState(null)
  const [description, setDescription] = useState('')
  const [takenOn, setTakenOn] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (!albumId && albums.length) setAlbumId(albums[0].id)
  }, [albums])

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
    if (!file || !albumId) return
    setBusy(true)
    setMessage('')
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const storagePath = `${albumId}/${crypto.randomUUID()}-${safeName}`
    try {
      await uploadMediaFile(file, storagePath, () => {})
      const { error } = await supabase.from('media').insert({
        album_id: albumId,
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
      setMessage(error.message)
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
      <label><span>Album</span><select value={albumId} onChange={event => setAlbumId(event.target.value)}>{albums.map(album => <option key={album.id} value={album.id}>{album.name}</option>)}</select></label>
      <label><span>Date</span><input type="date" value={takenOn} onChange={event => setTakenOn(event.target.value)} /></label>
      <label><span>Story</span><textarea rows="4" value={description} onChange={event => setDescription(event.target.value)} placeholder="Tell the story" /></label>
      {message && <Notice message={message} tone={message === 'Memory posted.' ? 'success' : 'error'} onDismiss={() => setMessage('')} />}
      <button className="primary wide-button" type="submit" disabled={busy || !file}>{busy ? 'Posting…' : 'Post memory'}</button>
    </form>
  )
}

export default function App() {
  const [tab, setTab] = useState('home')
  const [categories, setCategories] = useState([])
  const [albums, setAlbums] = useState([])
  const [media, setMedia] = useState([])
  const [loading, setLoading] = useState(true)
  const [selectedCategory, setSelectedCategory] = useState(null)
  const [selectedAlbumId, setSelectedAlbumId] = useState(null)
  const { session, isAdmin, authMessage, setAuthMessage, signIn, signOut, showAdminLogin, setShowAdminLogin, adminEmail, setAdminEmail, adminPassword, setAdminPassword, sendPasswordReset, passwordRecovery, setPasswordRecovery } = useAdminSession()

  async function loadAll() {
    setLoading(true)
    const [categoryResult, albumResult, mediaResult] = await Promise.all([
      supabase.from('categories').select('*, albums(count)').order('created_at'),
      supabase.from('albums').select('*').order('created_at'),
      supabase.from('media').select('*').order('created_at', { ascending: false })
    ])
    setCategories(categoryResult.data || [])
    setAlbums(albumResult.data || [])
    setMedia(mediaResult.data || [])
    setLoading(false)
  }

  useEffect(() => { if (supabase) loadAll() }, [])
  if (!supabase) return <main className="login"><h1>My Memories</h1><p className="muted">Supabase is not configured for this deployment yet.</p></main>
  if (passwordRecovery) return <PasswordRecovery onComplete={() => setPasswordRecovery(false)} />

  const selectedAlbum = albums.find(album => album.id === selectedAlbumId)

  async function addCategory(name, icon) {
    const { error } = await supabase.from('categories').insert({ name, icon })
    if (error) throw error
    await loadAll()
  }

  async function addAlbum(name, icon) {
    if (!selectedCategory) return
    const { error } = await supabase.from('albums').insert({ name, icon, category_id: selectedCategory.id })
    if (error) throw error
    await loadAll()
  }

  const openAlbum = albumId => {
    setSelectedAlbumId(albumId)
    setTab('explore')
  }

  return (
    <div className="insta-app">
      <header className="app-header">
        <button className="wordmark" onClick={() => { setSelectedCategory(null); setSelectedAlbumId(null); setTab('home') }}>My Memories</button>
        <button className="header-action" aria-label={isAdmin ? 'Sign out' : 'Admin sign in'} onClick={() => isAdmin ? signOut() : setShowAdminLogin(open => !open)}>
          {isAdmin ? 'Sign out' : <><span>Admin</span><NavIcon name="add" /></>}
        </button>
      </header>
      {showAdminLogin && !isAdmin && (
        <form className="admin-login insta-login" onSubmit={signIn}>
          <input type="email" value={adminEmail} onChange={event => setAdminEmail(event.target.value)} placeholder="Admin email" autoComplete="username" required />
          <input type="password" value={adminPassword} onChange={event => setAdminPassword(event.target.value)} placeholder="Password" autoComplete="current-password" required />
          <button className="primary" type="submit">Sign in</button>
          <button className="link" type="button" onClick={sendPasswordReset}>Reset password</button>
        </form>
      )}
      {authMessage && <Notice message={authMessage} tone={authMessage.startsWith('Password reset email sent') ? 'success' : 'error'} onDismiss={() => setAuthMessage('')} />}
      <main className="app-main">
        {tab === 'home' && (selectedCategory
          ? <Category cat={selectedCategory} onBack={() => setSelectedCategory(null)} isAdmin={isAdmin} />
          : <MemoryFeed categories={categories} albums={albums} media={media} loading={loading} onOpenCategory={setSelectedCategory} />)}
        {tab === 'explore' && (selectedAlbum
          ? <AlbumView album={selectedAlbum} isAdmin={isAdmin} onBack={() => setSelectedAlbumId(null)} />
          : <ExploreGrid media={media} loading={loading} onOpenAlbum={openAlbum} />)}
        {tab === 'add' && <><h1 className="view-title">New memory</h1><CreateMemory albums={albums} isAdmin={isAdmin} onCreated={loadAll} setTab={setTab} /></>}
        {tab === 'activity' && (
          <div className="activity-view">
            <h1 className="view-title">Activity</h1>
            <h3>Archive</h3>
            <div className="activity-item"><span className="activity-icon">📷</span><div><strong>{media.length} memories</strong><p>Photos and videos in the archive</p></div></div>
            <div className="activity-item"><span className="activity-icon">📁</span><div><strong>{albums.length} albums</strong><p>Organized across {categories.length} collections</p></div></div>
          </div>
        )}
        {tab === 'profile' && (
          <div className="profile-view">
            <h1 className="view-title">Profile</h1>
            <div className="profile-summary">
              <span className="profile-avatar">M</span>
              <div className="profile-stats"><div><strong>{media.length}</strong><span>Posts</span></div><div><strong>{categories.length}</strong><span>Chapters</span></div><div><strong>{albums.length}</strong><span>Albums</span></div></div>
            </div>
            <h2>My Memories</h2>
            <p className="profile-bio">Our life, in moments.</p>
            {isAdmin ? (
              <div className="profile-admin">
                <button className="soft-button" onClick={() => setTab('add')}>Add memory</button>
                <h3>Admin tools</h3>
                <AddForm withIcon placeholder="New collection name" onAdd={async (name, icon) => { await addCategory(name, icon) }} />
              </div>
            ) : <button className="soft-button" onClick={() => setShowAdminLogin(true)}>Admin sign in</button>}
          </div>
        )}
      </main>
      <nav className="bottom-nav" aria-label="Main navigation">
        {NAV_ITEMS.map(([name, label]) => <button key={name} className={tab === name ? 'active' : ''} onClick={() => { setTab(name); setSelectedCategory(null); if (name !== 'explore') setSelectedAlbumId(null) }} aria-label={label}><NavIcon name={name} /></button>)}
      </nav>
    </div>
  )
}
