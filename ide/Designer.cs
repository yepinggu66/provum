using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using Rectangle=System.Windows.Shapes.Rectangle;
using Microsoft.Win32;

namespace ProjectX {
partial class Studio {
 sealed class Layout {
  public string title="数值分析",hint="每个数值独立计算，可用逗号或空格分隔。",values="-10, 0, 10",button="开始计算",label="计算结果",accent="#086D63";
  public List<string> order=new List<string>{"title","input","button","chart","table"};
 }
 static readonly Dictionary<string,string> parts=new Dictionary<string,string>{
  {"title","标题与说明"},{"input","数值输入框"},{"button","计算按钮"},{"chart","柱状图"},{"table","结果表格"}
 };
 static readonly string[] accents={"#086D63","#3555BA","#8344A0","#AB5126"};
 static bool Valid(Layout l){
  return l!=null&&l.order!=null&&l.order.All(parts.ContainsKey)&&l.order.Count==l.order.Distinct().Count()&&l.order.Contains("input")&&l.order.Contains("button")&&
   (l.order.Contains("table")||l.order.Contains("chart"))&&accents.Contains(l.accent)&&!String.IsNullOrWhiteSpace(l.title)&&!String.IsNullOrWhiteSpace(l.button)&&!String.IsNullOrWhiteSpace(l.label)&&l.hint!=null&&l.values!=null&&l.values.Length<=800;
 }
 static void MoveBlock(Layout l,string key,string before){
  if(!parts.ContainsKey(key)||before==key)return;
  l.order.Remove(key);
  int i=before==null?-1:l.order.IndexOf(before);
  l.order.Insert(i<0?l.order.Count:i,key);
 }
 static void DragHandle(FrameworkElement el,string key){
  Point origin=new Point();bool down=false;
  el.Cursor=Cursors.Hand;
  el.PreviewMouseLeftButtonDown+=(s,e)=>{origin=e.GetPosition(el);down=true;};
  el.PreviewMouseLeftButtonUp+=(s,e)=>down=false;
  el.MouseMove+=(s,e)=>{
   if(!down||e.LeftButton!=MouseButtonState.Pressed||(origin-e.GetPosition(el)).Length<6)return;
   down=false;DragDrop.DoDragDrop(el,new DataObject("ProjectX.Part",key),DragDropEffects.Move);
  };
 }
 static void DropHere(FrameworkElement el,Action<string> action){
  el.AllowDrop=true;
  el.DragOver+=(s,e)=>{e.Effects=e.Data.GetDataPresent("ProjectX.Part")?DragDropEffects.Move:DragDropEffects.None;e.Handled=true;};
  el.Drop+=(s,e)=>{e.Handled=true;var key=e.Data.GetData("ProjectX.Part") as string;if(key!=null&&parts.ContainsKey(key))action(key);};
 }
 Layout layout=new Layout();
 readonly Dictionary<Doc,Layout> designs=new Dictionary<Doc,Layout>();
 StackPanel canvas;
 void Designer(){
  if(!System.Text.RegularExpressions.Regex.IsMatch(Mask(current.Box.Text),@"\bfn\s+kernel\s*\(")){
   if(MessageBox.Show(win,"当前文件没有 kernel 数值入口。打开 curve.px 示例开始设计吗？","界面设计器",MessageBoxButton.YesNo)!=MessageBoxResult.Yes)return;
   Open(Path.Combine(home,"workspace","curve.px"));
  }
  if(!designs.TryGetValue(current,out layout)){
   layout=new Layout();
   if(current.Title=="deviation.px"){layout.title="读数偏差检测";layout.hint="标称值为 100，偏差超过 5% 时返回 true。";layout.values="94.9, 95, 100, 105, 105.1";}
   designs[current]=layout;
  }
  var w=BuildDesigner();w.ShowDialog();
 }
 Window BuildDesigner(){
  var w=Tool("Project X Studio   /   界面设计器",1110,770);
  var all=new DockPanel();w.Content=new Border{Padding=new Thickness(18),Background=w.Background,Child=all};
  var top=new DockPanel{Margin=new Thickness(0,0,0,16)};DockIt(all,top);
  var bar=new StackPanel{Orientation=Orientation.Horizontal};DockIt(top,bar,Dock.Right);
  var title=Caption("界面设计器   /   "+current.Title,"86E6C9");title.FontSize=18;top.Children.Add(title);
  var palette=new StackPanel{Width=164,Margin=new Thickness(0,0,16,0)};
  DockIt(all,palette,Dock.Left);
  palette.Children.Add(Caption("组件库","EAF0FA"));
  var edit=new StackPanel{Margin=new Thickness(16,0,0,0)};
  DockIt(all,new ScrollViewer{Width=246,Content=edit,VerticalScrollBarVisibility=ScrollBarVisibility.Auto},Dock.Right);
  canvas=new StackPanel{Margin=new Thickness(20),Background=Ink("F3F7FA")};
  var view=new ScrollViewer{Content=canvas,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,Background=Ink("F3F7FA")};
  all.Children.Add(view);
  DropHere(view,k=>{MoveBlock(layout,k,null);RenderDesign();});
  foreach(var pair in parts){
   string key=pair.Key;
   var b=Btn("＋  "+pair.Value,()=>{if(!layout.order.Contains(key)){MoveBlock(layout,key,null);RenderDesign();}});
   b.Margin=new Thickness(0,4,0,4);b.Height=40;DragHandle(b,key);palette.Children.Add(b);
  }
  palette.Children.Add(Caption("从这里拖入组件，或点击添加。拖动画布中的组件可调整顺序。"));
  palette.Children.Add(Caption("画布仅预览布局，图表和表格使用示意数据。导出后由当前 kernel 实际计算。","83B8D7"));
  edit.Children.Add(Caption("组件属性","EAF0FA"));
  var entries=new List<TextBox>();
  Action<string,string,Action<string>> field=(name,text,set)=>{
   edit.Children.Add(Caption(name));var box=Entry(text);box.MaxLength=800;box.Margin=new Thickness(0,0,0,10);entries.Add(box);edit.Children.Add(box);
   box.TextChanged+=(s,e)=>{set(box.Text);RenderDesign();};
  };
  field("标题",layout.title,x=>layout.title=x);field("说明",layout.hint,x=>layout.hint=x);
  field("初始数值 · 将写入导出文件",layout.values,x=>layout.values=x);
  field("按钮文字",layout.button,x=>layout.button=x);field("结果列名称",layout.label,x=>layout.label=x);
  edit.Children.Add(Caption("主题色"));var colors=new WrapPanel();edit.Children.Add(colors);
  foreach(var a in accents){
   string hex=a;
   var b=Btn("●",()=>{layout.accent=hex;RenderDesign();});b.Background=Ink(a.Substring(1));b.Width=42;colors.Children.Add(b);
  }
  var note=Caption("布局可保存为 JSON，计算逻辑保留在 .px 文件中。","8FC6D3");edit.Children.Add(note);
  Action<Action> attempt=fn=>{try{fn();}catch(Exception e){note.Text=e.Message;note.Foreground=Ink("FF9B86");}};
  bar.Children.Add(Btn("载入布局",()=>attempt(()=>{
   var pick=new OpenFileDialog{Filter="Project X 布局|*.json"};
   if(pick.ShowDialog(w)!=true)return;
   if(new FileInfo(pick.FileName).Length>16384)throw new Exception("布局文件过大。");
   var data=json.Deserialize<Layout>(Read(pick.FileName));if(!Valid(data))throw new Exception("布局不完整或组件无效。");
   layout=data;designs[current]=layout;
   var vals=new[]{data.title,data.hint,data.values,data.button,data.label};
   for(int i=0;i<vals.Length;i++)entries[i].Text=vals[i];RenderDesign();
  })));
  bar.Children.Add(Btn("保存布局",()=>attempt(()=>{
   if(!Valid(layout))throw new Exception("需要输入、按钮、至少一项结果组件和非空标题。");
   var dlg=new SaveFileDialog{Filter="Project X 布局|*.json",DefaultExt=".json",FileName=System.IO.Path.GetFileNameWithoutExtension(current.Title)+".layout.json"};
   if(dlg.ShowDialog(w)==true)File.WriteAllText(dlg.FileName,json.Serialize(layout),utf);
  })));
  bar.Children.Add(Btn("生成 EXE",()=>attempt(()=>{
   if(!Valid(layout))throw new Exception("请保留输入、按钮、至少一项结果组件及非空标题与标签。");
   w.Close();Start("window");
  }),true));
  bar.Children.Add(Btn("导出 HTML",()=>attempt(()=>{
   if(!Valid(layout))throw new Exception("请保留输入、按钮、至少一项结果组件及非空标题与标签。");
   w.Close();Start("design");
  }),true));
  RenderDesign();return w;
 }
 void RenderDesign(){
  canvas.Children.Clear();
  var color=Ink(layout.accent.Substring(1));
  var note=Caption("布局预览    /    "+layout.order.Count+" 个组件","63788D");canvas.Children.Add(note);
  foreach(string name in layout.order){
   string key=name;var content=new StackPanel();
   var box=new Border{Background=Brushes.White,Padding=new Thickness(14,10,14,14),BorderBrush=Ink("D8E4EB"),BorderThickness=new Thickness(1),CornerRadius=new CornerRadius(8),Margin=new Thickness(0,4,0,4),Child=content};
   var row=new DockPanel();
   var remove=Btn("×",()=>{layout.order.Remove(key);RenderDesign();});remove.Background=Brushes.Transparent;remove.Foreground=Ink("688095");remove.Padding=new Thickness(6,0,6,2);
   DockIt(row,remove,Dock.Right);
   var grip=Caption("⠿   "+parts[key],"678298");grip.FontSize=12;row.Children.Add(grip);content.Children.Add(row);
   DragHandle(grip,key);DropHere(box,k=>{MoveBlock(layout,k,key);RenderDesign();});
   if(key=="title"){var h=Caption(layout.title,"182E44");h.FontWeight=FontWeights.Bold;h.FontSize=19;content.Children.Add(h);content.Children.Add(Caption(layout.hint,"556B82"));}
   if(key=="input")content.Children.Add(new Border{Background=Ink("F5F8FA"),Padding=new Thickness(8,2,8,0),Child=Caption(layout.values,"22364E")});
   if(key=="button")content.Children.Add(new Border{Background=color,HorizontalAlignment=HorizontalAlignment.Left,CornerRadius=new CornerRadius(6),Padding=new Thickness(15,3,15,0),Child=Caption(layout.button,"FFFFFF")});
   if(key=="chart"){
    var bars=new System.Windows.Controls.Primitives.UniformGrid{Rows=1,Height=76};
    foreach(var h in new[]{23,41,32,56,47,65,37,58,70,51})bars.Children.Add(new Rectangle{Fill=color,Height=h,VerticalAlignment=VerticalAlignment.Bottom,Margin=new Thickness(6,0,6,0),RadiusX=3,RadiusY=3});
    content.Children.Add(bars);
   }
   if(key=="table")content.Children.Add(Caption("序号　　　　　 输入　　　　　 "+layout.label+"\n01　　　　　　 —　　　　　　 —","334E66"));
   canvas.Children.Add(box);
  }
  canvas.Children.Add(Caption("＋   拖到这里追加组件","6B879D"));
 }
}
}
