import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HealthBadge } from './HealthBadge';

describe('HealthBadge', () => {
  it('renders standard status labels', () => {
    const { rerender } = render(<HealthBadge status="OK" />);
    expect(screen.getByText('OK')).toBeInTheDocument();

    rerender(<HealthBadge status="CRITICAL" />);
    expect(screen.getByText('Critical')).toBeInTheDocument();

    rerender(<HealthBadge status="UNKNOWN" />);
    expect(screen.getByText('Unknown')).toBeInTheDocument();
  });

  it('renders degraded HA label when status is WARNING and degraded=true', () => {
    render(<HealthBadge status="WARNING" degraded />);
    expect(screen.getByText(/Degraded \(HA\)/i)).toBeInTheDocument();
  });

  it('renders downtime and acknowledged pills when flags are enabled', () => {
    render(<HealthBadge status="CRITICAL" inDowntime acknowledged compact />);
    expect(screen.getByText('Critical')).toBeInTheDocument();
    expect(screen.getByText('Downtime')).toBeInTheDocument();
    expect(screen.getByText('Ack')).toBeInTheDocument();
  });
});
