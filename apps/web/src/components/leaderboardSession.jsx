import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { AUTH_ENABLED, authClient } from '../config.js'

// Account session shared by the ranking, evidence and prompt pages. Kept apart
// from the legacy site shell so the routed leaderboard loads without it.
const LeaderboardSessionContext = createContext(null)

export function LeaderboardSessionProvider({ children, authEnabled = AUTH_ENABLED, client = authClient, initialSession = null }) {
  const [session, setSession] = useState(initialSession)
  const [isPending, setIsPending] = useState(authEnabled && !initialSession)
  const [error, setError] = useState(null)
  const generationRef = useRef(0)
  const [generation, setGeneration] = useState(0)

  const advanceGeneration = useCallback(() => {
    generationRef.current += 1
    setGeneration(generationRef.current)
    return generationRef.current
  }, [])

  const clear = useCallback(() => {
    advanceGeneration()
    setSession(null)
    setError(null)
    setIsPending(false)
  }, [advanceGeneration])

  const refresh = useCallback(async () => {
    if (!authEnabled) {
      setSession(null)
      setError(null)
      setIsPending(false)
      return null
    }
    const requestGeneration = generationRef.current
    setIsPending(true)
    const { data, error: authError } = await client.getSession()
    if (requestGeneration !== generationRef.current) return null
    setSession(data || null)
    setError(authError || null)
    setIsPending(false)
    return data || null
  }, [authEnabled, client])

  useEffect(() => {
    let cancelled = false
    if (!authEnabled || initialSession) {
      setIsPending(false)
      return undefined
    }
    const requestGeneration = generationRef.current
    client.getSession()
      .then(({ data, error: authError }) => {
        if (cancelled || requestGeneration !== generationRef.current) return
        setSession(data || null)
        setError(authError || null)
      })
      .finally(() => {
        if (!cancelled && requestGeneration === generationRef.current) setIsPending(false)
      })
    return () => { cancelled = true }
  }, [authEnabled, client, initialSession])

  const value = useMemo(() => ({
    session, isPending, error, refresh, clear, generation,
    isCurrentGeneration: (candidate) => candidate === generationRef.current,
  }), [clear, error, generation, isPending, refresh, session])
  return <LeaderboardSessionContext.Provider value={value}>{children}</LeaderboardSessionContext.Provider>
}

export function useLeaderboardSession() {
  const value = useContext(LeaderboardSessionContext)
  if (!value) throw new Error('LeaderboardSessionProvider is required')
  return value
}
