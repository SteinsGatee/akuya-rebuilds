import React,{useMemo,useState} from 'react'
import {useReactTable,getCoreRowModel,getFilteredRowModel,getSortedRowModel,getPaginationRowModel,flexRender} from '@tanstack/react-table'
import {ArrowDown,ArrowUp,ArrowUpDown,ChevronLeft,ChevronRight,Search,Download} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {Dialog,DialogContent,DialogDescription,DialogTitle,DialogTrigger} from '@/components/ui/dialog'
import {Table,TableBody,TableCell,TableHead,TableHeader,TableRow} from '@/components/ui/table'

function csv(fields,rows) {
  function field(value) {
    const v=String(value??'')
    const safe=typeof value==='string' && /^[=+\-@\t\r]/.test(v)?"'"+v:v
    return '"'+safe.replaceAll('"','""')+'"'
  }
  const matrix=[fields.map(x=>x.label),...rows.map(row=>fields.map(f=>row.original[f.key]))]
  const file=new Blob(['\ufeff'+matrix.map(line=>line.map(field).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'})
  const a=document.createElement('a')
  a.href=URL.createObjectURL(file);a.download='records.csv';a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}

export function DataTable({fields,rows,title='明细'}) {
  const [query,setQuery]=useState('')
  const [sorting,setSorting]=useState([])
  const columns=useMemo(()=>fields.map(field=>({
    id:field.key,accessorFn:row=>row[field.key],header:field.label,enableGlobalFilter:true,
    cell:cell=>typeof cell.getValue()==='number'?cell.getValue().toLocaleString('zh-CN'):String(cell.getValue()??'—')
  })),[fields])
  const table=useReactTable({data:rows,columns,state:{sorting,globalFilter:query},
    getColumnCanGlobalFilter:()=>true,globalFilterFn:'includesString',onSortingChange:setSorting,
    initialState:{pagination:{pageIndex:0,pageSize:5}},getCoreRowModel:getCoreRowModel(),
    getFilteredRowModel:getFilteredRowModel(),getSortedRowModel:getSortedRowModel(),getPaginationRowModel:getPaginationRowModel()})
  const filtered=table.getPrePaginationRowModel().rows
  return <section aria-label={title}>
    <div className="flex flex-wrap gap-3 items-center justify-between mb-4">
      <h2 className="text-xl font-semibold">{title}</h2>
      <div className="flex gap-2 max-sm:w-full">
        <label className="relative flex-1">
          <Search size={16} className="absolute left-3 top-3.5 text-muted-foreground pointer-events-none"/>
          <Input aria-label="查找记录" type="search" placeholder="查找记录" value={query}
            onChange={e=>{setQuery(e.target.value);table.setPageIndex(0)}} className="pl-9"/>
        </label>
        <Button variant="outline" onClick={()=>csv(fields,filtered)} disabled={!filtered.length}><Download size={16}/> 导出 CSV</Button>
      </div>
    </div>
    <div className="w-full overflow-x-auto border-y border-border" tabIndex={0} aria-label="记录表">
      <Table>
        <TableHeader>{table.getHeaderGroups().map(g=><TableRow key={g.id}>
          {g.headers.map(h=>{
            const order=h.column.getIsSorted()
            const Icon=order==='asc'?ArrowUp:order==='desc'?ArrowDown:ArrowUpDown
            return <TableHead key={h.id} scope="col" aria-sort={order==='asc'?'ascending':order==='desc'?'descending':'none'}>
              <Button variant="ghost" className="px-0" onClick={h.column.getToggleSortingHandler()}>
                {flexRender(h.column.columnDef.header,h.getContext())}<Icon size={14}/>
              </Button></TableHead>
          })}<TableHead scope="col">操作</TableHead>
        </TableRow>)}</TableHeader>
        <TableBody>{table.getRowModel().rows.map(row=><TableRow key={row.id}>
          {row.getVisibleCells().map(cell=><TableCell key={cell.id}>
            {flexRender(cell.column.columnDef.cell,cell.getContext())}
          </TableCell>)}
          <TableCell>
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="ghost" className="px-1 text-primary" aria-label={'查看 '+String(row.original[fields[0].key])}>详情</Button>
              </DialogTrigger>
              <DialogContent>
                <DialogTitle className="font-semibold text-xl pr-8">{String(row.original[fields[0].key])}</DialogTitle>
                <DialogDescription className="text-muted-foreground mt-1">原始记录</DialogDescription>
                <dl className="mt-5 divide-y divide-border">
                  {fields.map(f=><div key={f.key} className="flex gap-3 justify-between py-3">
                    <dt className="text-muted-foreground">{f.label}</dt>
                    <dd className="break-all text-right">{String(row.original[f.key]??'—')}</dd></div>)}
                </dl>
              </DialogContent>
            </Dialog>
          </TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </div>
    {!filtered.length&&<div className="py-9 text-center">没有匹配的记录。<Button variant="ghost" onClick={()=>setQuery('')}>清除搜索</Button></div>}
    <div className="flex items-center justify-between mt-3 text-sm">
      <span aria-live="polite">{filtered.length} 条记录</span>
      <div className="flex items-center gap-2">
        <Button variant="outline" aria-label="上一页" onClick={()=>table.previousPage()} disabled={!table.getCanPreviousPage()}><ChevronLeft size={16}/></Button>
        <span>{table.getState().pagination.pageIndex+1} / {Math.max(1,table.getPageCount())}</span>
        <Button variant="outline" aria-label="下一页" onClick={()=>table.nextPage()} disabled={!table.getCanNextPage()}><ChevronRight size={16}/></Button>
      </div>
    </div>
  </section>
}
