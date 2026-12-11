'use client';

import { Button, DialogTrigger, Heading, SvgInfoIcon } from '@bcgov/design-system-react-components';
import { Dialog, Popover } from 'react-aria-components';
import type { Dictionary } from '@/src/types/dictionary';
import styles from './WorkspaceForm.module.css';

export interface CstarInfoPopoverProps {
  dict: Dictionary;
}

/** Info icon that opens a popover explaining what CSTAR manages; sits beside the link to CSTAR. */
export function CstarInfoPopover({ dict }: Readonly<CstarInfoPopoverProps>) {
  const t = dict.workspaces.access;
  return (
    <DialogTrigger>
      <Button
        variant="tertiary"
        size="small"
        isIconButton
        aria-label={t.cstarInfoLabel}
        data-testid="cstar-info-button"
      >
        <SvgInfoIcon />
      </Button>
      <Popover className={styles.cstarPopover}>
        <Dialog className={styles.cstarDialog} data-testid="cstar-info-popover">
          <Heading slot="title" level={3}>
            {t.cstarInfoTitle}
          </Heading>
          <p>{t.cstarInfoIntro}</p>
          <p>{t.cstarInfoGroups}</p>
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
}

export default CstarInfoPopover;
