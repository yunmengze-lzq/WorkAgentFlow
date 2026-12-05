export function ReplyTimes({ times, onChange }: { times: string[]; onChange: (times: string[]) => void }) {
  return <fieldset className="data-details form-stack">
    <legend>集中处理时间（北京时间）</legend>
    <div className="operation-form-grid">
      {['第一批读取时间', '第二批读取时间'].map((label, index) => <label key={label}>{label}
        <input type="time" value={times[index] ?? ''} onChange={event => {
          const next = [times[0] ?? '', times[1] ?? '']
          next[index] = event.target.value
          onChange(next)
        }}/>
      </label>)}
    </div>
    <small className="muted">留空可停用对应时点。每到一个时点只读取一次，发出回复由你确认。</small>
  </fieldset>
}
