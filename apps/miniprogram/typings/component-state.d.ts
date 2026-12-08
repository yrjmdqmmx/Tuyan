// Non-reactive per-instance fields that components keep on `this` (timers,
// owner epochs, in-flight guards). They never enter setData, so they are typed
// here instead of through `(this as any)`. Lives outside miniprogram/ so it
// adds no package bytes.
declare namespace WechatMiniprogram.Component {
  type Timer = number | null | undefined
  type Unsubscribe = (() => void) | undefined
  interface InstanceProperties {
    // Ownership / staleness guards.
    owner?: string
    ownerId?: string
    epoch: number
    ownerEpoch: number
    authOperationEpoch: number
    securityOperationEpoch: number
    detached?: boolean
    visible?: boolean
    pageVisible?: boolean
    isPageVisible?: boolean
    // Monotonic request sequences.
    sequence: number
    loadSeq: number
    requestSequence: number
    refreshSequence: number
    refreshSerial: number
    inspectionSequence: number
    sourcesSequence: number
    uploadSequence: number
    // In-flight flags and keys.
    requestInFlight?: boolean
    statusInFlight?: boolean
    loadingRequest?: boolean
    resuming?: boolean
    pollingRequest?: string
    // Timers.
    timer: number
    draftTimer: Timer
    pollingTimer: Timer
    recoveryTimer: Timer
    paymentTimer: Timer
    deletionTimer: number
    authCooldownTimer: Timer
    resendCooldownTimer: Timer
    changePasswordCooldownTimer: Timer
    // Subscriptions.
    unsubscribe: Unsubscribe
    unsubscribeSession: Unsubscribe
    unsubscribeRegistry: Unsubscribe
    unsubscribeSecurity: Unsubscribe
    keyboardListener: (result: { height: number }) => void
    // Transient secrets kept out of view data.
    emailCode?: string
    oneUseCode?: string
    deletionProofCode?: string
    flow?: { state?: string; url: string; expiresAt: number }
    // Component-specific caches.
    baseHeight: number
    focusedProvider?: string
    undo?: { original: string; applied: string }
    references?: import('../miniprogram/utils/reference-library').ReferenceLibraryItem[]
    verificationObserver?: ReturnType<typeof import('../miniprogram/utils/verification-observer').createVerificationObserver>
    uploadFile?: import('../miniprogram/utils/refine-upload').RefineFile
    uploadTask?: WechatMiniprogram.RequestTask
    uploadCleanup?: () => Promise<void>
  }
}

// Feature-detected base-library APIs missing from the vendored typings.
declare namespace WechatMiniprogram {
  interface Wx {
    getWindowInfo?: () => { windowWidth: number; windowHeight: number }
    shareFileMessage?: (options: Record<string, unknown>) => void
  }
}
