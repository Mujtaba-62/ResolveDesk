import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Field, Input, Modal, Textarea } from '../src/components/ui'

// Mirrors how pages use Modal: an inline onClose and controlled fields whose
// state lives in the parent, so every keystroke re-renders the modal.
function Form({ onClose }: { onClose: () => void }) {
  const [f, setF] = useState({ name: '', description: '' })
  return (
    <Modal open onClose={() => onClose()} title="New department">
      <Field id="n" label="Name"><Input id="n" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field id="d" label="Description"><Textarea id="d" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
    </Modal>
  )
}

describe('Modal focus', () => {
  it('focuses the first field once and keeps focus while typing in the second field', async () => {
    const user = userEvent.setup()
    render(<Form onClose={() => {}} />)
    const name = screen.getByLabelText('Name')
    const desc = screen.getByLabelText('Description')
    expect(name).toHaveFocus()
    await user.type(name, 'IT')
    await user.click(desc)
    await user.type(desc, 'Main campus help desk')
    expect(desc).toHaveFocus()
    expect(desc).toHaveValue('Main campus help desk')
    expect(name).toHaveValue('IT')
  })

  it('still closes on Escape with the latest onClose', async () => {
    const onClose = vi.fn()
    render(<Form onClose={onClose} />)
    await userEvent.type(screen.getByLabelText('Description'), 'abc')
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledOnce()
  })
})
