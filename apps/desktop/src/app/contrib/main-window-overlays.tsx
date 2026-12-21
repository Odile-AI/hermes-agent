import type { ComponentProps } from 'react'

import { lazyComponent } from '@/lib/lazy-view'
// ODL-988: the desktop-install offer overlay loads when it is shown, not with
// the app shell.
const DesktopInstallOverlay = lazyComponent(
  async () => (await import('@/components/desktop-install-overlay')).DesktopInstallOverlay
)
import { FreeTierSignInDialog } from '@/components/free-tier/sign-in-dialog'
import { DesktopOnboardingOverlay } from '@/components/onboarding'
import { OnboardingEnd } from '@/components/onboarding/onboarding-end'
import { SharedMetricsConsentDialog } from '@/components/shared-metrics/consent-dialog'
import { isAuxiliaryWindow } from '@/store/windows'

type MainWindowOverlaysProps = Pick<
  ComponentProps<typeof DesktopOnboardingOverlay>,
  'enabled' | 'profile' | 'requestGateway' | 'onCompleted'
> &
  Pick<ComponentProps<typeof FreeTierSignInDialog>, 'onSelectModel'>

/** App-level prompts stay available even when the user hides all shell chrome. */
export function MainWindowOverlays({
  enabled,
  profile,
  requestGateway,
  onSelectModel,
  onCompleted
}: MainWindowOverlaysProps) {
  if (isAuxiliaryWindow()) {
    return null
  }

  return (
    <>
      <DesktopInstallOverlay />
      <DesktopOnboardingOverlay
        enabled={enabled}
        onCompleted={onCompleted}
        profile={profile}
        requestGateway={requestGateway}
      />
      <OnboardingEnd />
      <SharedMetricsConsentDialog enabled={enabled} profile={profile} />
      <FreeTierSignInDialog onSelectModel={onSelectModel} />
    </>
  )
}
