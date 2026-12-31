using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Input;
using System.Windows.Threading;

namespace ProjectX {
partial class Studio {
 static readonly Dictionary<string,Brush> palette=new Dictionary<string,Brush>();
 static Brush Ink(string hex){
  if(!palette.ContainsKey(hex)){var b=(SolidColorBrush)new BrushConverter().ConvertFromString("#"+hex);b.Freeze();palette[hex]=b;}
  return palette[hex];
 }
 const string keywords="let fn return if else while for in break continue discover where minimize maximize true false null";
 const string types="Int Float Bool String Array Set Object Any Null";
 const string builtin="print assert input len range abs int float sqrt str type keys sort push set intersect difference union mean sum min max round pow sin cos log";
 static readonly string[] Words=(keywords+" "+types+" "+builtin).Split(' ');
 static readonly HashSet<string> Kw=new HashSet<string>(keywords.Split(' ')),Ty=new HashSet<string>(types.Split(' ')),Fn=new HashSet<string>(builtin.Split(' '));
 static readonly Regex Tokens=new Regex(@"#.*|//.*|""(?:\\.|[^""\\])*""?|\b[\p{L}_][\p{L}\p{M}\d_]*|\b\d+(?:\.\d+)?(?:[Ee][-+]?\d+)?",RegexOptions.Compiled);
 static readonly Typeface CodeFont=new Typeface(new FontFamily("Consolas, Microsoft YaHei UI"),FontStyles.Normal,FontWeights.Normal,FontStretches.Normal);
 class Paint:FrameworkElement{
  public Doc D; public bool MarginOnly;
  protected override void OnRender(DrawingContext dc){
   TextBox box=D.Box;
   if(!box.IsLoaded||box.LineCount==0||box.ActualWidth==0)return;
   int first=Math.Max(0,D.LineOf(box.GetCharacterIndexFromPoint(new Point(9,1),true))-1);
   int cursor=D.LineOf(box.CaretIndex);
   for(int i=first;i<D.Starts.Count;i++){
    int start=D.Starts[i];
    Rect r=box.GetRectFromCharacterIndex(start);
    if(r.IsEmpty)break;
    if(r.Top>ActualHeight)break;
    double top=r.Top;
    if(MarginOnly){
     var no=Text((i+1).ToString(),13,(D.FocusLine==i+1?"FFD78B":i==cursor?"C7DCFF":"70859E"));
     dc.DrawText(no,new Point(47-no.Width,top+(r.Height-no.Height)/2));
     if(D.Marks.Contains(i+1))dc.DrawEllipse(Ink("FF766E"),null,new Point(11,top+r.Height/2),5,5);
     continue;
    }
    if(D.FocusLine==i+1)dc.DrawRectangle(Ink(D.IsError?"572731":"454027"),null,new Rect(0,top,ActualWidth,r.Height));
    else if(i==cursor && box.SelectionLength==0)dc.DrawRectangle(Ink("192434"),null,new Rect(0,top,ActualWidth,r.Height));
    string line=D.LineText(i).TrimEnd('\r','\n');
    if(line.Length==0)continue;
    var t=Text(line,box.FontSize,"D9E3F0");
    foreach(Match m in Tokens.Matches(line)){
     string s=m.Value,c=null;
     if(s.StartsWith("#")||s.StartsWith("//"))c="8199AE";
     else if(s[0]=='"')c="A6DFAB";
     else if(Char.IsDigit(s[0]))c="FFBD87";
     else if(Kw.Contains(s))c="CCAAFF";
     else if(Ty.Contains(s))c="69DCCA";
     else if(Fn.Contains(s)||Follows(line,m.Index+m.Length))c="7EBFFF";
     if(c!=null)t.SetForegroundBrush(Ink(c),m.Index,m.Length);
    }
    dc.DrawText(t,new Point(r.Left,top+(r.Height-t.Height)/2));
   }
  }
  bool Follows(string line,int index){
   while(index<line.Length&&Char.IsWhiteSpace(line[index]))index++;
   return index<line.Length&&line[index]=='(';
  }
  FormattedText Text(string s,double size,string color){
   return new FormattedText(s,System.Globalization.CultureInfo.CurrentUICulture,FlowDirection.LeftToRight,CodeFont,size,Ink(color),null,TextFormattingMode.Display,VisualTreeHelper.GetDpi(this).PixelsPerDip);
  }
 }
 class Doc {
  public string FileName,Title,Original;
  public Grid View=new Grid();
  public TextBox Box=new TextBox();
  public Dictionary<int,string> Conditions=new Dictionary<int,string>();
  public SortedSet<int> Marks=new SortedSet<int>();
  public int FocusLine;public bool IsError;
  public Paint Layer,Gutter;
  public bool Dirty{get{return Box.Text!=Original;}}
  public void Redraw(){Layer.InvalidateVisual();Gutter.InvalidateVisual();}
  public readonly List<int> Starts=new List<int>();
  void Scan(){
   Starts.Clear();Starts.Add(0);
   string text=Box.Text;
   for(int i=0;i<text.Length;i++){
    if(text[i]=='\r'&&i+1<text.Length&&text[i+1]=='\n')i++;
    if(text[i]=='\r'||text[i]=='\n')Starts.Add(i+1);
   }
  }
  public int LineOf(int pos){
   int i=Starts.BinarySearch(Math.Max(0,pos));
   return i>=0?i:-i-2;
  }
  public string LineText(int i){
   int start=Starts[i],end=i+1<Starts.Count?Starts[i+1]:Box.Text.Length;
   return Box.Text.Substring(start,end-start);
  }
  public void Jump(int line,int col=1){
   Box.UpdateLayout();
   if(line<1||line>Starts.Count)return;
   int offset=Starts[line-1];
   Box.CaretIndex=offset+Math.Min(Math.Max(col-1,0),LineText(line-1).TrimEnd('\r','\n').Length);
   Box.Focus();
   Rect rect=Box.GetRectFromCharacterIndex(offset); if(rect.Top<0||rect.Bottom>Box.ViewportHeight)Box.ScrollToVerticalOffset(Math.Max(0,Box.VerticalOffset+rect.Top-75));
   Redraw();
  }
  public Doc(Studio ui,string path,string title,string text){
   Title=title;FileName=path;
   View.Margin=new Thickness(0,9,0,0);
   View.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(56)});
   View.ColumnDefinitions.Add(new ColumnDefinition());
   Box.FontSize=16;Box.FontFamily=CodeFont.FontFamily;Box.Background=Brushes.Transparent;Box.Foreground=Brushes.Transparent;Box.CaretBrush=Ink("73E6BC");
   Box.SelectionBrush=Ink("4275AB");Box.SelectionOpacity=.65;Box.BorderThickness=new Thickness(0);
   Box.Padding=new Thickness(7,0,0,0);
   Box.AcceptsReturn=true;Box.AcceptsTab=true;Box.SpellCheck.IsEnabled=false;
   Box.VerticalScrollBarVisibility=ScrollBarVisibility.Auto;Box.HorizontalScrollBarVisibility=ScrollBarVisibility.Auto;
   TextBlock.SetLineHeight(Box,25);TextBlock.SetLineStackingStrategy(Box,LineStackingStrategy.BlockLineHeight);
   Box.Text=text;Scan();Original=Box.Text;
   Layer=new Paint{D=this,IsHitTestVisible=false,ClipToBounds=true,Margin=new Thickness(0,0,17,17)};
   Gutter=new Paint{D=this,MarginOnly=true,IsHitTestVisible=false,ClipToBounds=true};
   var pad=new Grid{Background=Brushes.Transparent,Cursor=Cursors.Hand,ToolTip="切换行断点"};
   pad.Children.Add(Gutter);
   pad.MouseLeftButtonDown+=(s,e)=>{
    for(int i=Math.Max(0,LineOf(Box.GetCharacterIndexFromPoint(new Point(9,1),true))-1);i<Starts.Count;i++){
     var r=Box.GetRectFromCharacterIndex(Starts[i]);if(r.Top>pad.ActualHeight)break;
     double y=e.GetPosition(pad).Y;
     if(y>=r.Top-3&&y<r.Bottom+4){ui.Toggle(i+1);break;}
    }
   };
   Grid.SetColumn(Box,1);Grid.SetColumn(Layer,1);
   View.Children.Add(pad);View.Children.Add(Layer);View.Children.Add(Box);
   Box.AddHandler(ScrollViewer.ScrollChangedEvent,new ScrollChangedEventHandler((s,e)=>{Redraw();ui.popup.IsOpen=false;}));
   Box.Loaded+=(s,e)=>Redraw();
   Box.SelectionChanged+=(s,e)=>{Redraw();ui.Position();};
   Box.TextChanged+=(s,e)=>{
    Scan();FocusLine=0;
    if(Marks.Count>0){
     var old=Marks.ToList();Marks.Clear();var savedConditions=Conditions;Conditions=new Dictionary<int,string>();
     foreach(int n in old){
      int line=n;
      foreach(var c in e.Changes){
       int here=previous.Substring(0,Math.Min(previous.Length,c.Offset)).Count(x=>x=='\n')+1;
       int remove=previous.Skip(c.Offset).Take(c.RemovedLength).Count(x=>x=='\n');
       int add=Box.Text.Skip(c.Offset).Take(c.AddedLength).Count(x=>x=='\n');
       if(line>here)line=Math.Max(here,line-remove)+add;
       else if(line==here && add>0 && (c.Offset==0||previous.ElementAtOrDefault(c.Offset-1)=='\n'))line+=add;
      }
      Marks.Add(line);if(savedConditions.ContainsKey(n))Conditions[line]=savedConditions[n];
     }
     ui.Points();
    }
    previous=Box.Text;Redraw();ui.Tabs();ui.QueueCheck();ui.popup.IsOpen=false;
   };
   previous=Box.Text;
   Box.PreviewKeyDown+=(s,e)=>{
    if(Box.IsReadOnly)return;
    if(e.Key==Key.Space&&Keyboard.Modifiers==ModifierKeys.Control){e.Handled=true;ui.Suggest();}
    else if(e.Key==Key.Tab&&Keyboard.Modifiers==ModifierKeys.None){e.Handled=true;Insert("    ");}
    else if(e.Key==Key.Enter&&Keyboard.Modifiers==ModifierKeys.None){
     int i=LineOf(Box.CaretIndex);
     if(i<0)return;
     string prefix=Box.Text.Substring(Starts[i],Box.CaretIndex-Starts[i]);
     e.Handled=true;Insert("\r\n"+Regex.Match(prefix,@"^\s*").Value+(prefix.TrimEnd().EndsWith("{")?"    ":""));
    }
   };
  }
  string previous;
  void Insert(string value){int at=Box.SelectionStart;Box.SelectedText=value;Box.Select(at+value.Length,0);}
 }
 readonly Popup popup=new Popup{StaysOpen=false,AllowsTransparency=true};
 void Suggest(){
  var d=current;if(d.Box.IsReadOnly)return;
  var b=d.Box;int end=b.CaretIndex;
  string prefix=Regex.Match(b.Text.Substring(0,end),@"[\p{L}\p{M}_0-9]+$").Value;
  var choices=Candidates(b.Text,end,prefix);
  if(choices.Length==0){State("无匹配项");return;}
  var list=new ListBox{ItemsSource=choices,SelectedIndex=0,MinWidth=190,MaxHeight=225,Foreground=Ink("D9E6F9"),Background=Ink("202C40"),BorderBrush=Ink("3B5675"),FontFamily=CodeFont.FontFamily,FontSize=16};
  Action accept=()=>{
   popup.IsOpen=false;
   if(current!=d||list.SelectedItem==null||b.IsReadOnly)return;
   b.Select(end-prefix.Length,prefix.Length);b.SelectedText=list.SelectedItem.ToString();b.CaretIndex=end-prefix.Length+list.SelectedItem.ToString().Length;b.Focus();
  };
  list.PreviewKeyDown+=(s,e)=>{if(e.Key==Key.Enter||e.Key==Key.Tab){e.Handled=true;accept();}else if(e.Key==Key.Escape){popup.IsOpen=false;b.Focus();}};
  list.MouseLeftButtonUp+=(s,e)=>accept();
  popup.Child=list;popup.PlacementTarget=b;popup.Placement=PlacementMode.Bottom;popup.PlacementRectangle=b.GetRectFromCharacterIndex(end);popup.IsOpen=true;list.Focus();
 }
}
}
