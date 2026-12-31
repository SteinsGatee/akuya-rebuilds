import React from 'react'
import { cn } from '@/lib/utils'

function element(tag,cls) {
  return function TableElement({className,...props}) {
    return React.createElement(tag,{...props,className:cn(cls,className)})
  }
}
export const Table=element('table','w-full text-left text-sm')
export const TableHeader=element('thead','text-muted-foreground bg-muted')
export const TableBody=element('tbody','divide-y divide-border')
export const TableRow=element('tr','transition-colors hover:bg-muted/60')
export const TableHead=element('th','px-4 py-1 font-medium whitespace-nowrap')
export const TableCell=element('td','px-4 py-3 whitespace-nowrap tabular-nums')
