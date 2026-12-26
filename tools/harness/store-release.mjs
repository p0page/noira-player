import {digest} from './identity.mjs';

export function packageVersion(input) {
  const parts=input?.split('.')??[];
  if(parts.length!==3 || parts[0]==='0' ||
    parts.some(x=>!/^(0|[1-9]\d{0,4})$/.test(x) || Number(x)>65535))
    throw Error('Use a three-part release version, e.g. 1.0.1');
  return input+'.0';
}

// The Store harness deliberately leaves Partner Center decisions unverified.
// Only a complete set of local passes can produce a handoff for review.
export function releaseSummary(report,head,version,bytes) {
  const required=['store-identity','session-isolation','media-transport','store-package','store-listing',
    'store-engine','store-upstream-inputs','store-pages','detector-tests','source-consistency'];
  const onlySubmission=items=>items?.length===1 && items[0]==='store-submission';
  const check=name=>report.checks.find(x=>x.case===name);
  const receipt=check('store-package')?.receipt;
  const submission=check('store-submission');
  if(report.head!==head || report.scope!=='store' || report.status!=='unverified' ||
    report.failed?.length!==0 || !onlySubmission(report.incomplete) || !onlySubmission(report.missing) ||
    !required.every(name=>check(name)?.status==='pass') ||
    submission?.status!=='unverified' || !submission.pending?.length ||
    receipt?.version!==version || receipt.partnerIdentity!=='verify-in-partner-center' ||
    receipt.status!=='local-package-only' || receipt.publishable!==false ||
    digest(bytes)!==report.build || receipt.sha256!==report.build)
    throw Error('Local release verification incomplete. Inspect the harness report.');
  return {version,head,run:report.run,msix:report.build,status:'local-review-only',
    uploaded:false,pending:submission.pending,pages:check('store-pages').pages,
    upstreamReviewSha256:check('store-upstream-inputs').bundleSha256};
}
